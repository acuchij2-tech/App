import { and, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { auditLogs, companies, licenses, purchaseOrders } from './schema.ts';
import { getOrCreateUser } from './users.ts';

export async function upsertCompanyForFirebaseUser(params: {
  uid: string;
  userEmail: string;
  displayName?: string;
  clientId: string;
  razonSocial: string;
  rfc: string;
  regimenFiscal?: string;
  email: string;
  telefono?: string;
  planCode?: string;
}) {
  try {
    const dbUser = await getOrCreateUser(params.uid, params.userEmail, params.displayName || '');
    const rows = await db
      .insert(companies)
      .values({
        userId: dbUser.id,
        clientId: params.clientId,
        razonSocial: params.razonSocial,
        rfc: params.rfc,
        regimenFiscal: params.regimenFiscal || '601',
        email: params.email,
        telefono: params.telefono || '',
        planCode: params.planCode || 'BASICO',
        status: 'ACTIVO',
      })
      .onConflictDoUpdate({
        target: companies.clientId,
        set: {
          userId: dbUser.id,
          razonSocial: params.razonSocial,
          rfc: params.rfc,
          regimenFiscal: params.regimenFiscal || '601',
          email: params.email,
          telefono: params.telefono || '',
          planCode: params.planCode || 'BASICO',
        },
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Database query failed in upsertCompanyForFirebaseUser:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getOwnedCompanyByClientId(uid: string, clientId: string) {
  try {
    const dbUser = await getOrCreateUser(uid, '', '');
    const rows = await db
      .select()
      .from(companies)
      .where(and(eq(companies.clientId, clientId), eq(companies.userId, dbUser.id)));
    return rows[0] || null;
  } catch (error) {
    console.error('Database query failed in getOwnedCompanyByClientId:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function persistProvisionedOrderToCloudSql(params: {
  company: {
    clientId: string;
    razonSocial: string;
    rfc: string;
    regimenFiscal: string;
    email: string;
    telefono: string;
    planCode: string;
    status: string;
  };
  purchaseOrder: {
    folio: string;
    clientId: string;
    clientName: string;
    rfc: string;
    email: string;
    planCode: string;
    durationMonths: number;
    amountMxn: number;
    currency: string;
    paymentMethod: string;
    speiReference: string;
    status: string;
    licenseId: string | null;
    notes: string;
  };
  license?: {
    licenseId: string;
    purchaseOrderFolio: string | null;
    clientId: string;
    clientName: string;
    rfc: string;
    userId: string;
    planCode: string;
    planLabel: string;
    status: string;
    expiresAt: string;
  } | null;
  actor: string;
  role: string;
  ip: string;
}) {
  if (!process.env.SQL_HOST || !process.env.SQL_USER || !process.env.SQL_DB_NAME) {
    return;
  }
  try {
    await db
      .insert(companies)
      .values({
        clientId: params.company.clientId,
        razonSocial: params.company.razonSocial,
        rfc: params.company.rfc,
        regimenFiscal: params.company.regimenFiscal,
        email: params.company.email,
        telefono: params.company.telefono,
        planCode: params.company.planCode,
        status: params.company.status,
      })
      .onConflictDoUpdate({
        target: companies.clientId,
        set: {
          razonSocial: params.company.razonSocial,
          email: params.company.email,
          planCode: params.company.planCode,
          status: params.company.status,
        },
      });

    await db
      .insert(purchaseOrders)
      .values({
        folio: params.purchaseOrder.folio,
        clientId: params.purchaseOrder.clientId,
        clientName: params.purchaseOrder.clientName,
        rfc: params.purchaseOrder.rfc,
        email: params.purchaseOrder.email,
        planCode: params.purchaseOrder.planCode,
        durationMonths: params.purchaseOrder.durationMonths,
        amountMxn: params.purchaseOrder.amountMxn.toFixed(2),
        currency: params.purchaseOrder.currency,
        paymentMethod: params.purchaseOrder.paymentMethod,
        speiReference: params.purchaseOrder.speiReference,
        status: params.purchaseOrder.status,
        licenseId: params.purchaseOrder.licenseId,
        notes: params.purchaseOrder.notes,
      })
      .onConflictDoUpdate({
        target: purchaseOrders.folio,
        set: {
          status: params.purchaseOrder.status,
          licenseId: params.purchaseOrder.licenseId,
        },
      });

    if (params.license) {
      await db
        .insert(licenses)
        .values({
          licenseId: params.license.licenseId,
          purchaseOrderFolio: params.license.purchaseOrderFolio,
          clientId: params.license.clientId,
          clientName: params.license.clientName,
          rfc: params.license.rfc,
          userIdCode: params.license.userId,
          planCode: params.license.planCode,
          planLabel: params.license.planLabel,
          status: params.license.status,
          expiresAt: new Date(params.license.expiresAt),
        })
        .onConflictDoUpdate({
          target: licenses.licenseId,
          set: {
            status: params.license.status,
          },
        });
    }

    await db.insert(auditLogs).values({
      actor: params.actor,
      role: params.role,
      companyId: params.company.clientId,
      module: 'CloudSQL',
      action: 'PURCHASE_ORDER_SYNCED',
      targetId: params.purchaseOrder.folio,
      detail: `Orden ${params.purchaseOrder.folio} sincronizada con Cloud SQL`,
      ip: params.ip,
    });
  } catch (error) {
    console.error('Database query failed in persistProvisionedOrderToCloudSql:', error);
  }
}
