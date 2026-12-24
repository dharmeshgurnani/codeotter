// The pull request and the review the stub serves, shared with the journeys that assert them.
export const ACCESS_TOKEN = "verify-access-token";
export const PR = { repo: "acme/shop", number: 7, title: "Apply the discount to order totals", file: "src/price.ts", sha: "a".repeat(40) };
export const SUMMARY = "The discount is divided by 10, so a 5% discount takes half the price.";
export const FINDING = { title: "Discount divides by 10 instead of 100", detail: "A 5% discount removes 50% of the total. Divide by 100.", suggestion: "  return sum - sum * discount / 100;" };
