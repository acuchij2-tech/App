import { relations } from 'drizzle-orm';
import {
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('CLIENTE_TITULAR'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const companies = pgTable('companies', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  clientId: text('client_id').notNull().unique(),
  razonSocial: text('razon_social').notNull(),
  rfc: text('rfc').notNull(),
  regimenFiscal: text('regimen_fiscal').notNull().default('601'),
  email: text('email').notNull(),
  telefono: text('telefono').notNull().default(''),
  planCode: text('plan_code').notNull().default('BASICO'),
  status: text('status').notNull().default('ACTIVO'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const purchaseOrders = pgTable('purchase_orders', {
  id: serial('id').primaryKey(),
  folio: text('folio').notNull().unique(),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  rfc: text('rfc').notNull(),
  email: text('email').notNull(),
  planCode: text('plan_code').notNull(),
  durationMonths: integer('duration_months').notNull().default(12),
  amountMxn: numeric('amount_mxn', { precision: 14, scale: 2 }).notNull(),
  currency: text('currency').notNull().default('MXN'),
  paymentMethod: text('payment_method').notNull().default('SPEI'),
  speiReference: text('spei_reference').notNull(),
  status: text('status').notNull().default('PENDIENTE_PAGO'),
  licenseId: text('license_id'),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
  paidAt: timestamp('paid_at'),
});

export const licenses = pgTable('licenses', {
  id: serial('id').primaryKey(),
  licenseId: text('license_id').notNull().unique(),
  purchaseOrderFolio: text('purchase_order_folio'),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  rfc: text('rfc').notNull(),
  userIdCode: text('user_id_code').notNull(),
  planCode: text('plan_code').notNull(),
  planLabel: text('plan_label').notNull(),
  status: text('status').notNull().default('ACTIVA'),
  issuedAt: timestamp('issued_at').defaultNow(),
  expiresAt: timestamp('expires_at').notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actor: text('actor').notNull(),
  role: text('role').notNull(),
  companyId: text('company_id'),
  module: text('module').notNull(),
  action: text('action').notNull(),
  targetId: text('target_id').notNull().default(''),
  detail: text('detail').notNull().default(''),
  ip: text('ip').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const enterpriseStateSnapshots = pgTable('enterprise_state_snapshots', {
  id: serial('id').primaryKey(),
  snapshotKey: text('snapshot_key').notNull().unique(),
  payload: jsonb('payload').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  companies: many(companies),
}));

export const companiesRelations = relations(companies, ({ one }) => ({
  owner: one(users, {
    fields: [companies.userId],
    references: [users.id],
  }),
}));
