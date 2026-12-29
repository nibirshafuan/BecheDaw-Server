import { ObjectId } from "mongodb";

export type ListingCondition =
  | "new"
  | "like-new"
  | "good"
  | "fair";

export type ListingStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "sold"
  | "removed";

export interface Listing {
  _id?: ObjectId;
  sellerId: ObjectId;
  categoryId: ObjectId;
  title: string;
  description: string;
  price: number;
  originalPrice?: number;
  condition: ListingCondition;
  images: string[];
  location: string;
  status: ListingStatus;
  rejectionReason?: string;
  isFeatured: boolean;
  views: number;
  createdAt: Date;
  updatedAt: Date;
}
