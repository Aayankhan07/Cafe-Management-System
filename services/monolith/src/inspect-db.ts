import { prisma } from './shared/db';

async function main() {
  console.log('=== INSPECTING DB ===');
  
  const terminals = await prisma.terminal.findMany();
  console.log('Terminals in DB:', JSON.stringify(terminals, null, 2));

  const branches = await prisma.branch.findMany();
  console.log('Branches in DB:', JSON.stringify(branches, null, 2));

  const tables = await prisma.table.findMany();
  console.log('Tables in DB:', JSON.stringify(tables, null, 2));

  const staff = await prisma.staff.findMany();
  console.log('Staff in DB:', JSON.stringify(staff.map((s: any) => ({ id: s.id, name: s.name, role: s.role })), null, 2));
}

main().catch(console.error).finally(() => prisma.$disconnect());
