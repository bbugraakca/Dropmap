export const QUEUE_NAMES = {
  MATCH_PRODUCT: "match-product",
  FETCH_AMAZON: "fetch-amazon",
  FETCH_EBAY: "fetch-ebay",
  ONBOARD_SELLER: "onboard-seller",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const defaultJobOptions = {
  attempts: 3,
  backoff: {
    type: "exponential" as const,
    delay: 2000,
  },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 200 },
};
