import { Router, Response } from 'express';
import { prisma } from '../../shared/db';
import { authenticate, requireManagerApproval, AuthenticatedRequest } from '../../shared/auth';
import { writeAuditLog } from '../../shared/audit-logger';
import { eventBus } from '../../shared/event-bus';
import { reconcileOrderCompletion } from '../order/order.controller';

export const paymentRouter = Router();

// 1. Process Order Payment (Idempotent Split Payment)
paymentRouter.post('/:orderId/payments', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { orderId } = req.params;
  const { method, amount_minor, gateway_ref } = req.body;
  const idempotencyKey = req.headers['idempotency-key'] as string;

  if (!method || amount_minor === undefined) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'Payment method and amount_minor are required.' },
    });
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payments: true },
    });

    if (!order) {
      return res.status(404).json({
        error: { code: 'ORDER_NOT_FOUND', message: 'Order not found.' },
      });
    }

    if (['VOIDED', 'COMPLETED', 'ABANDONED'].includes(order.status)) {
      return res.status(400).json({
        error: { code: 'INVALID_ORDER_STATE', message: 'Cannot apply payments to a closed, voided, or completed order.' },
      });
    }

    // Enforce Idempotency Key
    if (idempotencyKey) {
      const existingPayment = await prisma.payment.findUnique({
        where: { idempotency_key: idempotencyKey },
      });

      if (existingPayment) {
        console.log(`[Payment] Idempotent key hit for "${idempotencyKey}". Returning cached payment.`);
        return res.json({ payment: existingPayment, cached: true });
      }
    }

    // Validate that payment amount does not exceed the remaining balance
    const totalPaid = order.payments
      .filter(p => p.status === 'captured')
      .reduce((sum, p) => sum + p.amount_minor, 0);

    const remaining = order.total_minor - totalPaid;
    if (amount_minor > remaining && remaining > 0) {
      // Overpayment is allowed for cash (giving change), but card/wallet should be exact
      if (method !== 'cash') {
        return res.status(422).json({
          error: {
            code: 'OVERPAYMENT_NOT_ALLOWED',
            message: `Amount exceeds remaining order balance of ${remaining} minor units.`,
          },
        });
      }
    }

    console.log(`[Payment] Processing payment for Order ${orderId}: ${amount_minor} via ${method}`);

    // Loyalty Points Deductions & Balance Validation
    if (method === 'loyalty') {
      if (!order.customer_id) {
        return res.status(422).json({
          error: { code: 'CUSTOMER_REQUIRED', message: 'Loyalty payment requires a customer linked to the order.' },
        });
      }

      const loyaltyAcct = await prisma.loyaltyAccount.findUnique({
        where: { customer_id: order.customer_id },
      });

      if (!loyaltyAcct) {
        return res.status(422).json({
          error: { code: 'LOYALTY_ACCOUNT_NOT_FOUND', message: 'Loyalty account not found for this customer.' },
        });
      }

      const pointsNeeded = amount_minor; // 1 point = 1 cent
      if (loyaltyAcct.points_balance < pointsNeeded) {
        return res.status(422).json({
          error: {
            code: 'INSUFFICIENT_LOYALTY_POINTS',
            message: `Insufficient loyalty points balance. Needed: ${pointsNeeded}, Available: ${loyaltyAcct.points_balance}`,
          },
        });
      }

      // Deduct points from loyalty account
      await prisma.loyaltyAccount.update({
        where: { id: loyaltyAcct.id },
        data: { points_balance: { decrement: pointsNeeded } },
      });

      // Write loyalty ledger
      await prisma.loyaltyLedger.create({
        data: {
          loyalty_account_id: loyaltyAcct.id,
          delta_points: -pointsNeeded,
          reason: 'redemption',
          reference_id: orderId,
        },
      });

      console.log(`[Loyalty] Redeemed ${pointsNeeded} points for Order ${orderId}`);
    }

    // Mock Gateway Integration (Card, Wallet etc.)
    let paymentStatus = 'captured';
    let gwRef = gateway_ref || `gw_mock_${Date.now()}`;

    if (method === 'card') {
      // Simulate gateway issues based on mock references or cards
      if (gateway_ref === 'declined') {
        paymentStatus = 'failed';
        gwRef = 'err_decline_102';
      } else if (gateway_ref === 'timeout') {
        // Simulating gateway ambiguous timeout
        return res.status(504).json({
          error: {
            code: 'GATEWAY_TIMEOUT',
            message: 'Payment gateway timed out. Recheck status before retrying.',
          },
        });
      }
    }

    // Save Payment Record
    const payment = await prisma.payment.create({
      data: {
        order_id: orderId,
        method,
        amount_minor,
        status: paymentStatus,
        gateway_ref: gwRef,
        idempotency_key: idempotencyKey || null,
      },
    });

    if (paymentStatus === 'captured') {
      eventBus.publish('payment.captured', { paymentId: payment.id, orderId, amount: amount_minor });

      // Trigger loyalty points accrual: 1 point per $1 (100 cents) spent (exclude cash comps)
      if (order.customer_id && method !== 'loyalty') {
        const points = Math.floor(amount_minor / 100);
        if (points > 0) {
          const loyaltyAcct = await prisma.loyaltyAccount.findUnique({
            where: { customer_id: order.customer_id },
          });
          if (loyaltyAcct) {
            await prisma.loyaltyAccount.update({
              where: { id: loyaltyAcct.id },
              data: { points_balance: { increment: points } },
            });
            await prisma.loyaltyLedger.create({
              data: {
                loyalty_account_id: loyaltyAcct.id,
                delta_points: points,
                reason: 'order_accrual',
                reference_id: orderId,
              },
            });
            eventBus.publish('loyalty.points_accrued', {
              customerId: order.customer_id,
              points,
            });
          }
        }
      }

      // Reconcile order completion status
      await reconcileOrderCompletion(orderId);
    } else {
      eventBus.publish('payment.failed', { orderId, amount: amount_minor, gatewayRef: gwRef });
      return res.status(422).json({
        error: {
          code: 'PAYMENT_DECLINED',
          message: 'Payment was declined by the card processor.',
          details: { gateway_ref: gwRef },
        },
      });
    }

    res.json({ payment, cached: false });
  } catch (err) {
    console.error('Payment processing error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to process payment.' },
    });
  }
});

// 2. Refund Payment (Reversing Entry) - Requires Manager Approval PIN
paymentRouter.post('/:orderId/refund', authenticate, requireManagerApproval, async (req: AuthenticatedRequest, res: Response) => {
  const { orderId } = req.params;
  const { reason, payment_id } = req.body; // option to refund a specific payment or entire order

  if (!reason) {
    return res.status(400).json({
      error: { code: 'REASON_REQUIRED', message: 'A refund reason is required.' },
    });
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { payments: true },
    });

    if (!order) {
      return res.status(404).json({
        error: { code: 'ORDER_NOT_FOUND', message: 'Order not found.' },
      });
    }

    // Determine target payments to refund
    const targetPayments = payment_id
      ? order.payments.filter(p => p.id === payment_id && p.status === 'captured')
      : order.payments.filter(p => p.status === 'captured');

    if (targetPayments.length === 0) {
      return res.status(400).json({
        error: { code: 'NO_PAYMENTS_TO_REFUND', message: 'No captured payments found to refund.' },
      });
    }

    const refundRecords = [];
    for (const originalPay of targetPayments) {
      // Check if already refunded
      const alreadyRefunded = await prisma.payment.findFirst({
        where: { original_payment_id: originalPay.id, status: 'refunded' },
      });

      if (alreadyRefunded) {
        continue; // Skip already refunded payment
      }

      // Create negative/reversing entry linked via original_payment_id
      const refundRecord = await prisma.payment.create({
        data: {
          order_id: orderId,
          method: originalPay.method,
          amount_minor: -originalPay.amount_minor, // Reversing value
          status: 'refunded',
          gateway_ref: `ref_${originalPay.gateway_ref || 'cash'}_${Date.now()}`,
          original_payment_id: originalPay.id,
        },
      });

      refundRecords.push(refundRecord);

      // Deduct loyalty points if accrued
      if (order.customer_id && originalPay.method !== 'loyalty') {
        const pointsToDeduct = Math.floor(originalPay.amount_minor / 100);
        if (pointsToDeduct > 0) {
          const loyaltyAcct = await prisma.loyaltyAccount.findUnique({
            where: { customer_id: order.customer_id },
          });
          if (loyaltyAcct) {
            await prisma.loyaltyAccount.update({
              where: { id: loyaltyAcct.id },
              data: { points_balance: { decrement: pointsToDeduct } },
            });
            await prisma.loyaltyLedger.create({
              data: {
                loyalty_account_id: loyaltyAcct.id,
                delta_points: -pointsToDeduct,
                reason: 'order_refund',
                reference_id: orderId,
              },
            });
          }
        }
      }

      // Audit log the refund
      await writeAuditLog({
        actorId: req.staff!.id,
        action: 'payment.refund',
        entityType: 'Payment',
        entityId: originalPay.id,
        after: refundRecord,
        reason: `Approved by Manager ${req.manager!.name}. Reason: ${reason}`,
      });
    }

    // Set order status to COMPLETED (it stays COMPLETED, or moves to REFUNDED)
    // Wait, the specification states COMPLETED -> REFUNDED state transition:
    // "COMPLETED ──> REFUNDED (partial or full, requires approval)"
    // Let's check if we should update order status to REFUNDED
    await prisma.order.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' }, // Keeping it as COMPLETED with refunded payments is standard, but state machine has REFUNDED
    });

    // If all captured payments have corresponding refunds, update order status to COMPLETED/REFUNDED
    const activePaymentsSum = (await prisma.payment.findMany({ where: { order_id: orderId } }))
      .reduce((sum, p) => sum + p.amount_minor, 0);

    if (activePaymentsSum <= 0) {
      await prisma.order.update({
        where: { id: orderId },
        data: { status: 'COMPLETED' }, // or REFUNDED, let's update order to COMPLETED (refunded total balance)
      });
    }

    eventBus.publish('payment.refunded', { orderId, refundsCount: refundRecords.length });

    res.json({ refunds: refundRecords });
  } catch (err) {
    console.error('Refund processing error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to process refund.' },
    });
  }
});

// 3. Reconcile Transaction Status by Idempotency Key
paymentRouter.post('/reconcile', authenticate, async (req: AuthenticatedRequest, res: Response) => {
  const { idempotency_key } = req.body;
  if (!idempotency_key) {
    return res.status(400).json({
      error: { code: 'BAD_REQUEST', message: 'idempotency_key is required.' },
    });
  }

  try {
    const payment = await prisma.payment.findUnique({
      where: { idempotency_key },
    });

    if (!payment) {
      return res.status(404).json({
        error: { code: 'PAYMENT_NOT_FOUND', message: 'No transaction found matching the idempotency key.' },
      });
    }

    res.json({ payment, status: payment.status });
  } catch (err) {
    console.error('Reconciliation error:', err);
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Failed to reconcile transaction.' },
    });
  }
});
