import { err, ok, type Result } from "@repo/utils";
import { scraperError, type ScraperError } from "../errors.js";
import { ErrorCodes } from "../errors.js";

export function parsePriceFromText(text: string): number | undefined {
  const m = text.replace(/,/g, "").match(/(\d+(?:\.\d+)?)/);
  if (!m) {
    return undefined;
  }
  return Number.parseFloat(m[1]);
}

export function parseSoldCountFromText(text: string): Result<number, ScraperError> {
  const m = text.match(/([\d,]+)\s+sold/i);
  if (!m) {
    return err(
      scraperError(
        ErrorCodes.EBAY_SALES_COUNT_PARSE_FAILED,
        "EBAY_SALES_COUNT_PARSE_FAILED: Could not parse sales count",
      ),
    );
  }
  const n = Number.parseInt(m[1].replace(/,/g, ""), 10);
  if (Number.isNaN(n)) {
    return err(
      scraperError(
        ErrorCodes.EBAY_SALES_COUNT_PARSE_FAILED,
        "EBAY_SALES_COUNT_PARSE_FAILED: Invalid number for sales count",
      ),
    );
  }
  return ok(n);
}
