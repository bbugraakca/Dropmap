import { Queue } from "bullmq";
import { QUEUE_NAMES, defaultJobOptions } from "@repo/config";
import type { ConnectionOptions } from "bullmq";
import type { MatchJobPayload } from "../modules/matching/matching.types.js";
import type { OnboardSellerJobPayload } from "../modules/seller/onboarding.types.js";

export type AppQueues = {
  matchProduct: Queue<MatchJobPayload, unknown, string>;
  fetchAmazon: Queue<MatchJobPayload, unknown, string>;
  fetchEbay: Queue<MatchJobPayload, unknown, string>;
  onboardSeller: Queue<OnboardSellerJobPayload, unknown, string>;
};

export function createQueues(connection: ConnectionOptions): AppQueues {
  const opts = { connection, defaultJobOptions };
  return {
    matchProduct: new Queue<MatchJobPayload>(QUEUE_NAMES.MATCH_PRODUCT, opts),
    fetchAmazon: new Queue<MatchJobPayload>(QUEUE_NAMES.FETCH_AMAZON, opts),
    fetchEbay: new Queue<MatchJobPayload>(QUEUE_NAMES.FETCH_EBAY, opts),
    onboardSeller: new Queue<OnboardSellerJobPayload>(QUEUE_NAMES.ONBOARD_SELLER, opts),
  };
}

export async function enqueueMatchProduct(
  queues: AppQueues,
  payload: MatchJobPayload,
): Promise<void> {
  await queues.matchProduct.add("match-product", payload);
}

export async function enqueueMatchProductBulk(
  queues: AppQueues,
  payloads: MatchJobPayload[],
): Promise<void> {
  if (payloads.length === 0) return;
  await queues.matchProduct.addBulk(
    payloads.map((data) => ({ name: "match-product", data })),
  );
}

export async function enqueueOnboardSeller(
  queues: AppQueues,
  payload: OnboardSellerJobPayload,
): Promise<void> {
  await queues.onboardSeller.add("onboard-seller", payload);
}
