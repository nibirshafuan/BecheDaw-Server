import { ObjectId } from "mongodb";

export interface Review {
  _id?: ObjectId;
  orderId: ObjectId;
  listingId: ObjectId;
  buyerId: ObjectId;
  sellerId: ObjectId;
  rating: number;
  comment: string;
  createdAt: Date;
  updatedAt: Date;
}
