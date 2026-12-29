import { Db } from "mongodb";
import { COLLECTIONS } from "./collections";

const collectionNames = Object.values(COLLECTIONS);

export const initializeDatabase = async (db: Db): Promise<void> => {
  const existingCollections = await db
    .listCollections({}, { nameOnly: true })
    .toArray();

  const existingNames = existingCollections.map(
    (collection) => collection.name
  );

  for (const name of collectionNames) {
    if (!existingNames.includes(name)) {
      await db.createCollection(name);
      console.log(`Collection created: ${name}`);
    } else {
      console.log(`Collection already exists: ${name}`);
    }
  }

  await Promise.all([
    db.collection(COLLECTIONS.USERS).createIndex(
      { email: 1 },
      { unique: true, name: "unique_user_email" }
    ),

    db.collection(COLLECTIONS.USERS).createIndex(
      { role: 1, sellerStatus: 1 },
      { name: "user_role_seller_status" }
    ),

    db.collection(COLLECTIONS.CATEGORIES).createIndex(
      { name: 1 },
      { unique: true, name: "unique_category_name" }
    ),

    db.collection(COLLECTIONS.LISTINGS).createIndex(
      { title: "text", description: "text" },
      { name: "listing_text_search" }
    ),

    db.collection(COLLECTIONS.LISTINGS).createIndex(
      { categoryId: 1, status: 1, price: 1 },
      { name: "listing_category_status_price" }
    ),

    db.collection(COLLECTIONS.LISTINGS).createIndex(
      { sellerId: 1, createdAt: -1 },
      { name: "listing_seller_created" }
    ),

    db.collection(COLLECTIONS.LISTINGS).createIndex(
      { status: 1, isFeatured: 1, createdAt: -1 },
      { name: "listing_featured_status" }
    ),

    db.collection(COLLECTIONS.LISTINGS).createIndex(
      { views: -1 },
      { name: "listing_popularity" }
    ),

    db.collection(COLLECTIONS.ORDERS).createIndex(
      { buyerId: 1, createdAt: -1 },
      { name: "orders_buyer_created" }
    ),

    db.collection(COLLECTIONS.ORDERS).createIndex(
      { sellerId: 1, createdAt: -1 },
      { name: "orders_seller_created" }
    ),

    db.collection(COLLECTIONS.ORDERS).createIndex(
      { status: 1, paymentStatus: 1 },
      { name: "orders_status_payment" }
    ),

    db.collection(COLLECTIONS.PAYMENTS).createIndex(
      { transactionId: 1 },
      { unique: true, name: "unique_payment_transaction" }
    ),

    db.collection(COLLECTIONS.PAYMENTS).createIndex(
      { orderId: 1 },
      { name: "payment_order" }
    ),

    db.collection(COLLECTIONS.REVIEWS).createIndex(
      { orderId: 1 },
      { unique: true, name: "unique_review_per_order" }
    ),

    db.collection(COLLECTIONS.REVIEWS).createIndex(
      { sellerId: 1, createdAt: -1 },
      { name: "reviews_seller_created" }
    ),

    db.collection(COLLECTIONS.SELLER_APPLICATIONS).createIndex(
      { userId: 1, createdAt: -1 },
      { name: "seller_application_user" }
    ),

    db.collection(COLLECTIONS.SELLER_APPLICATIONS).createIndex(
      { status: 1, createdAt: -1 },
      { name: "seller_application_status" }
    )
  ]);

  console.log("Database indexes initialized successfully");
  console.log("Bechedaw database initialization completed");
};
