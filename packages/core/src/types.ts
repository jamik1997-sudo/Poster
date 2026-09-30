export type ID = string;

export type UserRole = "owner" | "admin" | "manager" | "cashier" | "waiter" | "storekeeper";

export interface Money {
  amount: number;
  currency: "UZS";
}

export interface Product {
  id: ID;
  name: string;
  sku?: string;
  barcode?: string;
  categoryId?: ID;
  price: Money;
  active: boolean;
}

export interface CartLine {
  id: ID;
  productId: ID;
  name: string;
  quantity: number;
  unitPrice: Money;
  discountAmount: number;
}

export interface Sale {
  id: ID;
  locationId: ID;
  shiftId: ID;
  status: "draft" | "paid" | "refunded" | "void";
  lines: CartLine[];
  total: Money;
  createdAt: string;
}
