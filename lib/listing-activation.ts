/** A partial or uncertain creation never offers the activation shortcut. */
export function canOfferListingActivation(result: {
  paused?: boolean;
  descriptionAdded?: boolean;
} | null | undefined): boolean {
  return result?.paused === true && result.descriptionAdded === true;
}

/** A successful response without actual text is still an unverified description. */
export function hasVerifiedListingDescription(description: {
  plain_text?: unknown;
  text?: unknown;
} | null | undefined): boolean {
  return typeof description?.plain_text === "string" && description.plain_text.trim().length > 0;
}
