export const stages = [
  "Order Confirmed",
  "Vendor Preparing",
  "Ready for Collection",
  "Collected by Delivery Partner",
  "On the Way",
  "Arrived at Collection Point",
  "Ready to Collect",
  "Collected by Student",
];
export const statusName = (n: number) => (n === -1 ? "Cancelled" : stages[n]);
export const paymentStatusLabel = (status?: string) =>
  ({
    pending: "Payment pending",
    paid: "Paid",
    refund_pending: "Demo refund pending (no live provider)",
    refunded: "Refunded",
    failed: "Payment failed",
    not_applicable: "Not applicable",
  })[status || "paid"] || "Paid";
export type Data = Record<string, any>;
export const rupees = (n: number) => "₹" + Number(n).toLocaleString("en-IN");
export const roles = {
  student: "Student",
  canteen: "Canteen Manager",
  delivery: "Delivery Partner",
  admin: "College Administrator",
};
export const mealCategories = [
  "Breakfast",
  "Lunch",
  "Snacks",
  "Beverages",
  "Fast Food",
  "Vegetarian",
  "Non-Vegetarian",
  "Budget Meals",
];
export const demoDomain = "@campus.demo";
