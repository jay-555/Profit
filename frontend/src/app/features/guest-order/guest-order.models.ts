export interface GuestMenuOption { id: string; name: string; price: number; dietaryType: string; }
export interface GuestMenuGroup { id: string; name: string; minSelections: number; maxSelections: number; options: GuestMenuOption[]; }
export interface GuestMenuVariant { id: string; name: string; price: number; }
export interface GuestMenuItem {
  id: string;
  name: string;
  description: string | null;
  dietaryType: string;
  isBestseller: boolean;
  imageUrl?: string | null;
  price: number;
  variants: GuestMenuVariant[];
  groups: GuestMenuGroup[];
}
export interface GuestMenuCategory { id: string; name: string; items: GuestMenuItem[]; }
export interface GuestMenu {
  restaurantName: string;
  outletName: string;
  tableLabel: string;
  currency: string;
  /** Why this table cannot order right now, or null when it can. */
  orderingNote: string | null;
  categories: GuestMenuCategory[];
}

export interface GuestOrderLine { menuItemId: string; variantId: string | null; modifierOptionIds: string[]; quantity: number; notes: string | null; }
export interface GuestOrderSubmission { requestId: string; lines: GuestOrderLine[]; expectedSubtotal: number; }

export type GuestOrderStatus = 'waiting' | 'accepted' | 'declined' | 'expired';
export interface GuestOrder {
  id: string;
  status: GuestOrderStatus;
  subtotal: number;
  createdAt: string;
  declineReason: string | null;
  lines: { itemName: string; variantName: string | null; optionNames: string[]; quantity: number; notes: string | null; unitPrice: number }[];
}
