import { ObjectId } from "mongodb";

export type SellerApplicationStatus =
  | "pending"
  | "approved"
  | "rejected";

export interface SellerApplication {
  _id?: ObjectId;
  userId: ObjectId;
  shopName: string;
  shopDescription: string;
  businessAddress: string;
  contactNumber: string;
  status: SellerApplicationStatus;
  reviewedBy?: ObjectId;
  reviewNote?: string;
  reviewedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}
