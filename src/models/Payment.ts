import { ObjectId } from "mongodb";

export type PaymentProvider = "stripe" | "sslcommerz";

export type PaymentRecordStatus =
  | "initiated"
  | "pending"
  | "completed"
  | "failed"
  | "refunded";

export interface Payment {
  _id?: ObjectId;
  orderId: ObjectId;
  buyerId: ObjectId;
  transactionId: string;
  provider: PaymentProvider;
  amount: number;
  currency: string;
  status: PaymentRecordStatus;
  paymentMethod?: string;
  providerSessionId?: string;
  providerTransactionId?: string;
  verifiedAt?: Date;
  refundedAt?: Date;
  refundRequired?: boolean;
  refundReason?: string;
  createdAt: Date;
  updatedAt: Date;
}
