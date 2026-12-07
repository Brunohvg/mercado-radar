export type IdentifierRequirement = "required" | "conditional" | "optional" | "not_listed";

export function listingIdentifierRequirement(attributes: Array<{ id: string; required: boolean; conditionalRequired: boolean }>): IdentifierRequirement {
  const gtin = attributes.find((attribute) => attribute.id === "GTIN");
  if (gtin?.required) return "required";
  if (gtin?.conditionalRequired) return "conditional";
  return gtin ? "optional" : "not_listed";
}
