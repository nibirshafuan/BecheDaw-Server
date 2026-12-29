import { Router, Response } from "express";
import { getDB } from "../config/db";
import { COLLECTIONS } from "../config/collections";
import { authenticate, AuthenticatedRequest } from "../middlewares/authMiddleware";

const router = Router();

interface ListingResult {
  _id: string;
  title: string;
  description: string;
  price: number;
  originalPrice?: number;
  condition: string;
  images: string[];
  location: string;
  category: string;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

router.post("/chat", authenticate, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { message } = req.body;

    if (typeof message !== "string" || message.trim().length < 2 || message.trim().length > 1000) {
      res.status(400).json({
        success: false,
        message: "Message must contain 2 to 1000 characters"
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      res.status(503).json({
        success: false,
        message: "AI Shopping Assistant is not configured yet"
      });
      return;
    }

    const db = getDB();
    const searchText = message.trim();

    let rawListings: Record<string, any>[] = [];

    try {
      rawListings = await db.collection(COLLECTIONS.LISTINGS)
        .find(
          { $text: { $search: searchText }, status: "approved" },
          { projection: { score: { $meta: "textScore" } } }
        )
        .sort({ score: { $meta: "textScore" } })
        .limit(10)
        .toArray();
    } catch {
      rawListings = [];
    }

    if (rawListings.length === 0) {
      const words = searchText
        .split(/\s+/)
        .map((word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .filter((word: string) => word.length >= 2)
        .slice(0, 6);

      if (words.length > 0) {
        const pattern = words.join("|");

        rawListings = await db.collection(COLLECTIONS.LISTINGS)
          .find({
            status: "approved",
            $or: [
              { title: { $regex: pattern, $options: "i" } },
              { description: { $regex: pattern, $options: "i" } },
              { location: { $regex: pattern, $options: "i" } }
            ]
          })
          .sort({ createdAt: -1 })
          .limit(10)
          .toArray();
      }
    }

    if (rawListings.length === 0) {
      res.status(200).json({
        success: true,
        message: "No matching products found",
        data: {
          answer: "Sorry, I couldn't find a matching product in our currently approved listings. Try another product name or search term.",
          recommendations: []
        }
      });
      return;
    }

    const categoryIds = [
      ...new Set(rawListings.map(item => item.categoryId?.toString()).filter(Boolean))
    ];

    const categories = await db.collection(COLLECTIONS.CATEGORIES)
      .find({
        _id: { $in: categoryIds.map((id: string) => new (require("mongodb").ObjectId)(id)) }
      })
      .toArray();

    const categoryMap = new Map(
      categories.map(category => [category._id.toString(), category.name])
    );

    const listings: ListingResult[] = rawListings.map(item => ({
      _id: item._id.toString(),
      title: item.title,
      description: item.description,
      price: item.price,
      ...(item.originalPrice !== undefined && { originalPrice: item.originalPrice }),
      condition: item.condition,
      images: item.images || [],
      location: item.location,
      category: categoryMap.get(item.categoryId?.toString()) || "Other"
    }));

    const prompt = `
You are Bechedaw.com AI Shopping Assistant.

User message:
${searchText}

Available approved marketplace listings (the ONLY products you may recommend):
${JSON.stringify(listings)}

Rules:
1. Recommend only products from the supplied listings.
2. Never invent a product, listing ID, price, discount, condition, location or availability.
3. Recommend only listing IDs exactly as supplied.
4. If none of the supplied listings match the user's intent, return an empty recommendedListingIds array.
5. Explain recommendations briefly and honestly.
6. Respond in the same language as the user when possible.
7. Do not claim a listing is available beyond its supplied approved status.
8. Return valid JSON only, using this exact structure:
{
  "answer": "Helpful response to the user",
  "recommendedListingIds": ["exact-listing-id"]
}
`;

    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2
          }
        })
      }
    );

    const geminiData = await geminiResponse.json() as GeminiResponse & {
      error?: { message?: string };
    };

    if (!geminiResponse.ok) {
      console.error("Gemini API error:", geminiData.error?.message);
      res.status(502).json({
        success: false,
        message: "AI assistant service is temporarily unavailable"
      });
      return;
    }

    const generatedText = geminiData.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("");

    if (!generatedText) {
      res.status(502).json({
        success: false,
        message: "AI assistant returned an empty response"
      });
      return;
    }

    let aiResult: { answer?: string; recommendedListingIds?: string[] };

    try {
      aiResult = JSON.parse(generatedText);
    } catch {
      res.status(502).json({
        success: false,
        message: "AI assistant returned an invalid response"
      });
      return;
    }

    const allowedIds = new Set(listings.map(item => item._id));

    const recommendedIds = Array.isArray(aiResult.recommendedListingIds)
      ? [...new Set(aiResult.recommendedListingIds.filter(
          (id): id is string => typeof id === "string" && allowedIds.has(id)
        ))]
      : [];

    const recommendations = recommendedIds
      .map(id => listings.find(item => item._id === id))
      .filter((item): item is ListingResult => Boolean(item));

    res.status(200).json({
      success: true,
      message: "AI shopping response generated successfully",
      data: {
        answer: typeof aiResult.answer === "string"
          ? aiResult.answer
          : "Here are some matching products from our marketplace.",
        recommendations
      }
    });
  } catch (error) {
    console.error("AI assistant error:", error);
    res.status(500).json({
      success: false,
      message: "Failed to process AI shopping request"
    });
  }
});

export default router;

