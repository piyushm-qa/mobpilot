/**
 * Organization (tenant) schemas.
 *
 * Every organization's data lives in its own Postgres schema named org_<organizations.id>.
 * The name is a generated column on public.organizations and is never taken from user input.
 * Every schema name still passes this validator before it is used, and it is always quoted.
 */

/** org_ followed by the organization's BIGINT id. Nothing else is ever used as a schema name. */
export const TENANT_SCHEMA_PATTERN = /^org_[1-9][0-9]{0,18}$/;

/**
 * Default schema of every tenant model. It never exists, so a query that forgot to bind a
 * tenant model to an organization fails ("relation tenant_unbound.x does not exist") instead
 * of reading a public table with the same name.
 */
export const TENANT_PLACEHOLDER_SCHEMA = "tenant_unbound";

export const isTenantSchemaName = (name: unknown): name is string =>
  typeof name === "string" && TENANT_SCHEMA_PATTERN.test(name);

export const assertSchemaName = (name: unknown): string => {
  if (!isTenantSchemaName(name)) {
    throw new Error("Invalid organization schema name");
  }
  return name;
};

export const schemaNameFor = (organizationId: string | number | bigint): string =>
  assertSchemaName(`org_${String(organizationId)}`);

/** Quotes an identifier that has already passed a validator (defence in depth). */
export const quoteIdent = (ident: string): string => `"${ident.replace(/"/g, '""')}"`;

const boundModels = new WeakMap<object, Map<string, unknown>>();

/**
 * Returns the tenant model bound to one organization schema (`Model.schema(schema)`), memoized
 * per model and schema. Every tenant query goes through this.
 *
 * Note: Sequelize ignores the binding for the junction model of a belongsToMany include, so
 * tenant code uses hasMany/belongsTo includes, each with an explicitly bound model.
 */
export const tenantModel = <M>(model: M, schema: string): M => {
  assertSchemaName(schema);
  let bySchema = boundModels.get(model as object);
  if (!bySchema) {
    bySchema = new Map();
    boundModels.set(model as object, bySchema);
  }
  let bound = bySchema.get(schema);
  if (!bound) {
    bound = (model as any).schema(schema);
    bySchema.set(schema, bound);
  }
  return bound as M;
};
