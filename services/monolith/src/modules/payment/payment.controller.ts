import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import {
  authenticate,
  requireManagerApproval,
  requirePermission,
  requireStaff,
  assertBranchAccess,
  AuthenticatedRequest,
} from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';
import { reconcileOrderCompletion, capturedTotal } from '../order/order.controller';
import { sendError, ApiError, conflict, notFound, requireEnum, requireInt, requireString, optionalString } from '../../shared/http';
import { getGateway } from './gateway';
import { recomputeTier } from '../customer/customer.controller';

export const paymentRouter = Router();

export const PAYMENT_METHODS = ['cash', 'card', 'loyalty', 'wallet'] as const;
const PAYABLE_STATES = ['PLACED', 'IN_PREPARATION', 'READY', 'SERVED'];

// 1. Process Order Payment (Idempotent Split Payment)
paymentRouter.post('/:orderId/payments', authenticate, requireStaff, requirePermission('payment:capture'), async (req: AuthenticatedRequest, res: Response) => {
  const { orderId } = req.params;

  try {
    const method = requireEnum(req.body.method, 'method', PAYMENT_METHODS);
    const amount_minor = requireInt(req.body.amount_minor, 'amount_minor', { min: 1, max: 10_000_000 });
    const idempotencyKey = optionalString(req.headers['idempotency-key'], 'Idempotency-Key', { max: 128 });
    const gatewayReference = optionalString(req.body.gateway_ref, 'gateway_ref', { max: 128 });

    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payments: true } });
    if (!order) throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    await assertBranchAccess(req.staff!, order.branch_id);

    if (idempotencyKey) {
      const existingPayment = await prisma.payment.findUnique({ where: { idempotency_key: idempotencyKey } });
      if (existingPayment) {
        if (existingPayment.order_id !== orderId) throw conflict('IDEMPOTENCY_KEY_REUSED', 'Idempotency key was used for another order.');
        return res.json({ payment: existingPayment, change_minor: existingPayment.change_minor ?? 0, order_status: order.status, cached: true });
      }
    }

    if (!PAYABLE_STATES.includes(order.status)) {
      return res.status(400).json({
        error: { code: 'INVALID_ORDER_STATE', message: 'Payments can only be taken on placed, open orders.' },
      });
    }

    const remaining = order.total_minor - capturedTotal(order.payments);
    if (remaining <= 0) throw conflict('ALREADY_PAID', 'This order is already fully paid.');

    // Cash may be over-tendered: only the remaining balance is applied, the rest is change.
    let applied = amount_minor;
    let tendered: number | null = null;
    let change: number | null = null;
    if (method === 'cash') {
      applied = Math.min(amount_minor, remaining);
      tendered = amount_minor;
      change = amount_minor - applied;
    } else if (amount_minor > remaining) {
      return res.status(422).json({
        error: { code: 'OVERPAYMENT_NOT_ALLOWED', message: `Amount exceeds remaining order balance of ${remaining} minor units.` },
      });
    }

    let paymentStatus = 'captured';
    let gwRef: string | null = null;

    if (method === 'card' || method === 'wallet') {
      let result;
      try {
        result = await getGateway().charge(applied, { method, reference: gatewayReference });
      } catch (gwErr: any) {
        if (gwErr?.code === 'GATEWAY_NOT_CONFIGURED') {
          throw new ApiError(503, 'GATEWAY_NOT_CONFIGURED', 'Card payments are not available: no payment gateway is configured.');
        }
        throw gwErr;
      }
      if (result.status === 'timeout') {
        return res.status(504).json({
          error: { code: 'GATEWAY_TIMEOUT', message: 'Payment gateway timed out. Recheck status before retrying.' },
        });
      }
      paymentStatus = result.status;
      gwRef = result.ref;
    }

    let accruedPoints = 0;
    let redeemedPoints = 0;
    let payment;
    try {
      payment = await prisma.$transaction(async (tx) => {
        if (method === 'loyalty' && paymentStatus === 'captured') {
          if (!order.customer_id) {
            throw new ApiError(422, 'CUSTOMER_REQUIRED', 'Loyalty payment requires a customer linked to the order.');
          }
          const loyaltyAcct = await tx.loyaltyAccount.findUnique({ where: { customer_id: order.customer_id } });
          if (!loyaltyAcct) throw new ApiError(422, 'LOYALTY_ACCOUNT_NOT_FOUND', 'Loyalty account not found for this customer.');

          const pointsNeeded = applied; // 1 point = 1 cent
          const debited = await tx.loyaltyAccount.updateMany({
            where: { id: loyaltyAcct.id, points_balance: { gte: pointsNeeded } },
            data: { points_balance: { decrement: pointsNeeded } },
          });
          if (debited.count === 0) {
            throw new ApiError(
              422,
              'INSUFFICIENT_LOYALTY_POINTS',
              `Insufficient loyalty points balance. Needed: ${pointsNeeded}, Available: ${loyaltyAcct.points_balance}`,
            );
          }
          await tx.loyaltyLedger.create({
            data: { loyalty_account_id: loyaltyAcct.id, delta_points: -pointsNeeded, reason: 'redemption', reference_id: orderId },
          });
          redeemedPoints = pointsNeeded;
        }

        const created = await tx.payment.create({
          data: {
            order_id: orderId,
            method,
            amount_minor: applied,
            tendered_minor: tendered,
            change_minor: change,
            status: paymentStatus,
            gateway_ref: gwRef,
            idempotency_key: idempotencyKey ?? null,
          },
        });

        // Accrue 1 point per $1 actually applied (not on loyalty redemptions).
        if (paymentStatus === 'captured' && order.customer_id && method !== 'loyalty') {
          const points = Math.floor(applied / 100);
          const acct = points > 0 ? await tx.loyaltyAccount.findUnique({ where: { customer_id: order.customer_id } }) : null;
          if (acct) {
            await tx.loyaltyAccount.update({ where: { id: acct.id }, data: { points_balance: { increment: points } } });
            await tx.loyaltyLedger.create({
              data: { loyalty_account_id: acct.id, delta_points: points, reason: 'order_accrual', reference_id: orderId },
            });
            accruedPoints = points;
            await recomputeTier(tx, acct.id);
          }
        }
        return created;
      });
    } catch (txErr: any) {
      // Two requests raced with the same idempotency key: return the winner.
      if (txErr?.code === 'P2002' && idempotencyKey) {
        const existing = await prisma.payment.findUnique({ where: { idempotency_key: idempotencyKey } });
        if (existing) {
          const current = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });
          return res.json({ payment: existing, change_minor: existing.change_minor ?? 0, order_status: current?.status, cached: true });
        }
      }
      throw txErr;
    }

    if (paymentStatus !== 'captured') {
      eventBus.publish('payment.failed', { orderId, branchId: order.branch_id, amount: applied, gatewayRef: gwRef });
      return res.status(422).json({
        error: { code: 'PAYMENT_DECLINED', message: 'Payment was declined by the card processor.', details: { gateway_ref: gwRef } },
      });
    }

    eventBus.publish('payment.captured', { paymentId: payment.id, orderId, branchId: order.branch_id, amount: applied });
    if (accruedPoints > 0) eventBus.publish('loyalty.points_accrued', { customerId: order.customer_id, points: accruedPoints });
    if (redeemedPoints > 0) eventBus.publish('loyalty.points_redeemed', { customerId: order.customer_id, points: redeemedPoints });

    await reconcileOrderCompletion(orderId);
    const after = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });

    res.json({ payment, change_minor: change ?? 0, order_status: after?.status, cached: false });
  } catch (err) {
    sendError(res, err, 'Failed to process payment.');
  }
});

// 2. Refund Payment (Reversing Entry) - Requires Manager Approval PIN
paymentRouter.post('/:orderId/refund', authenticate, requireStaff, requireManagerApproval, async (req: AuthenticatedRequest, res: Response) => {
  const { orderId } = req.params;

  try {
    const reason = requireString(req.body.reason, 'reason', { max: 500 });
    const paymentId = optionalString(req.body.payment_id, 'payment_id', { max: 64 });

    const order = await prisma.order.findUnique({ where: { id: orderId }, include: { payments: true } });
    if (!order) throw notFound('ORDER_NOT_FOUND', 'Order not found.');
    await assertBranchAccess(req.staff!, order.branch_id);

    if (['DRAFT', 'VOIDED', 'ABANDONED'].includes(order.status)) {
      return res.status(400).json({ error: { code: 'INVALID_ORDER_STATE', message: 'This order has nothing to refund.' } });
    }

    const refundedOriginals = new Set(order.payments.filter((p) => p.status === 'refunded' && p.original_payment_id).map((p) => p.original_payment_id));
    const targetPayments = order.payments.filter(
      (p) => p.status === 'captured' && !refundedOriginals.has(p.id) && (!paymentId || p.id === paymentId),
    );

    if (targetPayments.length === 0) {
      return res.status(400).json({ error: { code: 'NO_PAYMENTS_TO_REFUND', message: 'No captured payments found to refund.' } });
    }

    const { refundRecords, fullyRefunded } = await prisma.$transaction(async (tx) => {
      const records = [];
      const acct = order.customer_id ? await tx.loyaltyAccount.findUnique({ where: { customer_id: order.customer_id } }) : null;

      for (const originalPay of targetPayments) {
        const refundRecord = await tx.payment.create({
          data: {
            order_id: orderId,
            method: originalPay.method,
            amount_minor: -originalPay.amount_minor,
            status: 'refunded',
            gateway_ref: `ref_${originalPay.gateway_ref || originalPay.method}_${Date.now()}`,
            original_payment_id: originalPay.id,
          },
        });
        records.push(refundRecord);

        if (acct) {
          if (originalPay.method === 'loyalty') {
            // Give redeemed points back.
            await tx.loyaltyAccount.update({ where: { id: acct.id }, data: { points_balance: { increment: originalPay.amount_minor } } });
            await tx.loyaltyLedger.create({
              data: { loyalty_account_id: acct.id, delta_points: originalPay.amount_minor, reason: 'redemption_refund', reference_id: orderId },
            });
          } else {
            // Claw back points accrued by this payment, never below zero.
            const current = await tx.loyaltyAccount.findUnique({ where: { id: acct.id } });
            const clawback = Math.min(Math.floor(originalPay.amount_minor / 100), current?.points_balance ?? 0);
            if (clawback > 0) {
              await tx.loyaltyAccount.update({ where: { id: acct.id }, data: { points_balance: { decrement: clawback } } });
              await tx.loyaltyLedger.create({
                data: { loyalty_account_id: acct.id, delta_points: -clawback, reason: 'order_refund', reference_id: orderId },
              });
              await recomputeTier(tx, acct.id);
            }
          }
        }

        await writeAuditLog(
          {
            actorId: req.staff!.id,
            action: 'payment.refund',
            entityType: 'Payment',
            entityId: originalPay.id,
            after: refundRecord,
            reason: `Approved by Manager ${req.manager!.name}. Reason: ${reason}`,
          },
          tx,
        );
      }

      const stillCaptured = order.payments.filter(
        (p) => p.status === 'captured' && !refundedOriginals.has(p.id) && !targetPayments.some((t) => t.id === p.id),
      );
      const full = stillCaptured.length === 0;
      // COMPLETED -> REFUNDED per the state machine. Open orders stay open (unpaid) and can then be voided.
      if (full && order.status === 'COMPLETED') {
        await tx.order.update({ where: { id: orderId }, data: { status: 'REFUNDED' } });
      }
      return { refundRecords: records, fullyRefunded: full };
    });

    eventBus.publish('payment.refunded', { orderId, branchId: order.branch_id, refundsCount: refundRecords.length });
    if (fullyRefunded && order.status === 'COMPLETED') {
      eventBus.publish('order.refunded', { orderId, branchId: order.branch_id, reason });
    }

    res.json({ refunds: refundRecords, fully_refunded: fullyRefunded });
  } catch (err) {
    sendError(res, err, 'Failed to process refund.');
  }
});

// 3. Reconcile Transaction Status by Idempotency Key
paymentRouter.post('/reconcile', authenticate, requireStaff, requirePermission('payment:capture'), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const idempotency_key = requireString(req.body.idempotency_key, 'idempotency_key', { max: 128 });
    const payment = await prisma.payment.findUnique({ where: { idempotency_key }, include: { order: { select: { branch_id: true } } } });
    if (!payment) throw notFound('PAYMENT_NOT_FOUND', 'No transaction found matching the idempotency key.');
    await assertBranchAccess(req.staff!, payment.order.branch_id);
    const { order: _o, ...rest } = payment;
    res.json({ payment: rest, status: payment.status });
  } catch (err) {
    sendError(res, err, 'Failed to reconcile transaction.');
  }
});
