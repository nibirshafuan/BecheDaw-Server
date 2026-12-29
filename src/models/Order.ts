import { ObjectId } from "mongodb";

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "rejected";

export type PaymentStatus =
  | "unpaid"
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export interface Order {
  _id?: ObjectId;
  orderNumber: string;
  buyerId: ObjectId;
  sellerId: ObjectId;
  listingId: ObjectId;
  listingTitle: string;
  listingImage: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
  shippingAddress: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  createdAt: Date;
  updatedAt: Date;
  deliveredAt?: Date;
}
