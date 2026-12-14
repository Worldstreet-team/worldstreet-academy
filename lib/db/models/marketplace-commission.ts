import mongoose, { Schema, Document, Model, Types } from "mongoose"

/**
 * The Academy's commission on marketplace sales (team, 2026-12-13: "the admin
 * should be able to edit the commission percentage for the marketplace"). One
 * row, `key: "academy"`; while it is missing the rates are the constants in
 * ./earning.ts. Whole percents of the sale price that the ACADEMY keeps; the
 * seller keeps the rest. Read only through `marketplaceShares`
 * (lib/marketplace-shares.ts). Web-only collection: invisible to the Go API.
 */
export interface IMarketplaceCommission extends Document {
  _id: Types.ObjectId
  key: "academy"
  /** The Academy's cut of a sale made through the seller's own link. */
  ownLinkPercent: number
  /** The Academy's cut of a sale the Academy (or a partner) made. */
  academySalePercent: number
  updatedBy: Types.ObjectId | null
  /** Every change, oldest first. */
  history: { ownLinkPercent: number; academySalePercent: number; by: Types.ObjectId; at: Date }[]
  createdAt: Date
  updatedAt: Date
}

const MarketplaceCommissionSchema = new Schema<IMarketplaceCommission>(
  {
    key: { type: String, enum: ["academy"], default: "academy", unique: true },
    ownLinkPercent: { type: Number, required: true, min: 0, max: 100 },
    academySalePercent: { type: Number, required: true, min: 0, max: 100 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    history: {
      type: [
        {
          _id: false,
          ownLinkPercent: Number,
          academySalePercent: Number,
          by: { type: Schema.Types.ObjectId, ref: "User" },
          at: Date,
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
)

export const MarketplaceCommission: Model<IMarketplaceCommission> =
  mongoose.models.MarketplaceCommission ||
  mongoose.model<IMarketplaceCommission>("MarketplaceCommission", MarketplaceCommissionSchema)
