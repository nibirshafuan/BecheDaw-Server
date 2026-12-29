import { ObjectId } from "mongodb";

export type UserRole = "user" | "seller" | "admin";

export type SellerStatus =
  | "not-applied"
  | "pending"
  | "approved"
  | "rejected";

export interface User {
  _id?: ObjectId;
  name: string;
  email: string;
  image?: string;
  role: UserRole;
  sellerStatus: SellerStatus;
  phone?: string;
  address?: string;
  isBlocked: boolean;
  createdAt: Date;
  updatedAt: Date;
}
