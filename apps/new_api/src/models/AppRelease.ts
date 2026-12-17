import { DataTypes, Sequelize } from "sequelize";
import { RELEASE_ARCHES, RELEASE_PLATFORMS, RELEASE_STATUSES, RELEASE_UPDATE_TYPES } from "../helpers/constants";

/**
 * A desktop installer the admin uploaded (migration 20261216000002). The manifest and its
 * signature are stored exactly as signed; the app checks them itself before installing.
 */
export type AppReleaseAttributes = {
  id: string;
  uuid: string;
  platform: string;
  arch: string;
  kind: string;
  version: string;
  update_type: string;
  status: string;
  is_latest: boolean;
  notes?: string | null;
  file_name: string;
  size_bytes: string;
  sha512: string;
  manifest: string;
  signature: string;
  key_id: string;
  uploaded_at?: Date | null;
  file_removed_at?: Date | null;
  /** The installer in Vercel Blob (RELEASE_STORAGE=blob). */
  blob_url?: string | null;
  published_at?: Date | null;
  withdrawn_at?: Date | null;
  created_by?: string | null;
  published_by?: string | null;
  withdrawn_by?: string | null;
  created_at?: Date;
  updated_at?: Date | null;
  deleted_at?: Date | null;
};

module.exports = (sequelize: Sequelize) => {
  const AppRelease = sequelize.define(
    "AppRelease",
    {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true, allowNull: false },
      uuid: { type: DataTypes.UUID, allowNull: false, defaultValue: DataTypes.UUIDV4 },
      platform: { type: DataTypes.STRING(10), allowNull: false, validate: { isIn: [RELEASE_PLATFORMS as unknown as string[]] } },
      arch: { type: DataTypes.STRING(10), allowNull: false, validate: { isIn: [RELEASE_ARCHES as unknown as string[]] } },
      kind: { type: DataTypes.STRING(10), allowNull: false },
      version: { type: DataTypes.STRING(40), allowNull: false },
      update_type: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: "optional",
        validate: { isIn: [RELEASE_UPDATE_TYPES as unknown as string[]] },
      },
      status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: "draft", validate: { isIn: [RELEASE_STATUSES as unknown as string[]] } },
      is_latest: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      notes: { type: DataTypes.TEXT, allowNull: true },
      file_name: { type: DataTypes.STRING(200), allowNull: false },
      size_bytes: { type: DataTypes.BIGINT, allowNull: false },
      sha512: { type: DataTypes.STRING(128), allowNull: false },
      manifest: { type: DataTypes.TEXT, allowNull: false },
      signature: { type: DataTypes.STRING(200), allowNull: false },
      key_id: { type: DataTypes.STRING(32), allowNull: false },
      uploaded_at: { type: DataTypes.DATE, allowNull: true },
      file_removed_at: { type: DataTypes.DATE, allowNull: true },
      blob_url: { type: DataTypes.STRING(500), allowNull: true },
      published_at: { type: DataTypes.DATE, allowNull: true },
      withdrawn_at: { type: DataTypes.DATE, allowNull: true },
      created_by: { type: DataTypes.BIGINT, allowNull: true, references: { model: "users", key: "id" } },
      published_by: { type: DataTypes.BIGINT, allowNull: true, references: { model: "users", key: "id" } },
      withdrawn_by: { type: DataTypes.BIGINT, allowNull: true, references: { model: "users", key: "id" } },
      created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      updated_at: { type: DataTypes.DATE, allowNull: true },
      deleted_at: { type: DataTypes.DATE, allowNull: true },
    },
    {
      modelName: "AppRelease",
      tableName: "app_releases",
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  (AppRelease as any).modelName = "AppRelease";

  (AppRelease as any).associate = (models: any) => {
    AppRelease.belongsTo(models.User, { foreignKey: "created_by", as: "creator" });
    AppRelease.belongsTo(models.User, { foreignKey: "published_by", as: "publisher" });
  };

  return AppRelease;
};
