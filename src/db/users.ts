import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { companies, licenses, purchaseOrders, users } from './schema.ts';

export async function getOrCreateUser(uid: string, email: string, displayName = '') {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          ...(displayName ? { displayName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query failed in getOrCreateUser:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserCompanies(uid: string) {
  try {
    return await db
      .select({
        id: companies.id,
        clientId: companies.clientId,
        razonSocial: companies.razonSocial,
        rfc: companies.rfc,
        regimenFiscal: companies.regimenFiscal,
        email: companies.email,
        planCode: companies.planCode,
        status: companies.status,
        createdAt: companies.createdAt,
      })
      .from(companies)
      .innerJoin(users, eq(companies.userId, users.id))
      .where(eq(users.uid, uid));
  } catch (error) {
    console.error('Database query failed in getUserCompanies:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getPurchaseOrdersByEmail(email: string) {
  try {
    return await db
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.email, email));
  } catch (error) {
    console.error('Database query failed in getPurchaseOrdersByEmail:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getLicensesByClientId(clientId: string) {
  try {
    return await db
      .select()
      .from(licenses)
      .where(eq(licenses.clientId, clientId));
  } catch (error) {
    console.error('Database query failed in getLicensesByClientId:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
