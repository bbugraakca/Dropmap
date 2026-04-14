import { PrismaClient, ListingPlatform, Platform } from "@prisma/client";

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const seller = await prisma.seller.upsert({
    where: {
      platform_profileUrl: {
        platform: Platform.EBAY,
        profileUrl: "https://www.ebay.com/usr/demo",
      },
    },
    update: {},
    create: {
      name: "Demo Dropship Store",
      platform: Platform.EBAY,
      profileUrl: "https://www.ebay.com/usr/demo",
      totalListings: 120,
      estimatedSales: 5000,
    },
  });

  const p1 = await prisma.product.upsert({
    where: {
      sellerId_normalizedTitle: {
        sellerId: seller.id,
        normalizedTitle: "wireless earbuds bluetooth 5",
      },
    },
    update: {},
    create: {
      sellerId: seller.id,
      title: "Wireless Earbuds Bluetooth 5.0",
      normalizedTitle: "wireless earbuds bluetooth 5",
      image: "https://placehold.co/200x200",
      price: 24.99,
      salesCount: 450,
    },
  });

  await prisma.productListing.upsert({
    where: {
      productId_platform: {
        productId: p1.id,
        platform: ListingPlatform.AMAZON,
      },
    },
    update: {},
    create: {
      productId: p1.id,
      platform: ListingPlatform.AMAZON,
      url: "https://www.amazon.com/dp/B000000000",
      price: 29.99,
      matchScore: 0.82,
    },
  });

  await prisma.productListing.upsert({
    where: {
      productId_platform: {
        productId: p1.id,
        platform: ListingPlatform.EBAY,
      },
    },
    update: {},
    create: {
      productId: p1.id,
      platform: ListingPlatform.EBAY,
      url: "https://www.ebay.com/itm/123",
      price: 22.5,
      salesCount: 200,
      matchScore: 0.79,
    },
  });

  // eslint-disable-next-line no-console
  console.log("Seed completed.");
}

main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
