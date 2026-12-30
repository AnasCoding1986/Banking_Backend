const mongoose = require("mongoose");
const ledgerModel = require("./ledger.model");

const accountSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Account must be associated with a user"],
    },
    status: {
      type: String,
      enum: {
        values: ["active", "frozen", "closed"],
        message: "Status can be either active, frozen, or closed",
      },
      default: "active",
    },
    currency: {
      type: String,
      required: [true, "Currency is required"],
      default: "USD",
    },
    // Raised by every transfer out, so transfers from one account cannot overlap
    transferCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true },
);

accountSchema.index({ user: 1 }, { status: 1 });

accountSchema.methods.getBalance = async function (session) {
  const getBalance = await ledgerModel.aggregate([
    { $match: { account: this._id } },
    {
      $group: {
        _id: null,
        totalDebits: {
          $sum: {
            $cond: [{ $eq: ["$type", "debit"] }, "$amount", 0],
          },
        },
        totalCredits: {
          $sum: {
            $cond: [{ $eq: ["$type", "credit"] }, "$amount", 0],
          },
        },
      },
    },
    {
      $project: {
        _id: 0,
        balance: { $subtract: ["$totalCredits", "$totalDebits"] },
      },
    },
  ], { session });
  if (getBalance.length > 0) {
    return getBalance[0].balance;
  } else {
    return 0;
  }
};

const accountModel = mongoose.model("Account", accountSchema);

module.exports = accountModel;
