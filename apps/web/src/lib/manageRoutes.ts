export type ManageUiFamily="legacy"|"modern";

export type ManageRoute={
  posterPath:string;
  destination:string;
  family:ManageUiFamily;
  status:"mapped"|"verified";
};

const routes:ManageRoute[]=[
  {posterPath:"welcome",destination:"/dashboard",family:"legacy",status:"verified"},
  {posterPath:"dash/stat/:from/:to",destination:"/reports",family:"legacy",status:"mapped"},
  {posterPath:"dash/clients",destination:"/customers",family:"legacy",status:"mapped"},
  {posterPath:"dash/waiters",destination:"/reports?view=employees",family:"legacy",status:"mapped"},
  {posterPath:"dash/workshops/:from/:to",destination:"/reports?view=workshops",family:"legacy",status:"mapped"},
  {posterPath:"dash/category",destination:"/reports?view=categories",family:"legacy",status:"mapped"},
  {posterPath:"dash/products",destination:"/reports?view=products",family:"legacy",status:"mapped"},
  {posterPath:"dash/abc/:from/:to",destination:"/reports?view=abc",family:"legacy",status:"mapped"},
  {posterPath:"dash/receipts",destination:"/reports?view=receipts",family:"legacy",status:"mapped"},
  {posterPath:"dash/feedbacks",destination:"/reports?view=feedback",family:"legacy",status:"mapped"},
  {posterPath:"dash/payments",destination:"/reports?view=payments",family:"legacy",status:"mapped"},
  {posterPath:"dash/taxes",destination:"/reports?view=taxes",family:"legacy",status:"mapped"},
  {posterPath:"finance/transactions",destination:"/finance?view=transactions",family:"legacy",status:"mapped"},
  {posterPath:"finance/cashflow",destination:"/finance?view=cashflow",family:"legacy",status:"mapped"},
  {posterPath:"finance/cash_shift/all/:from/:to",destination:"/reports?view=shifts",family:"legacy",status:"mapped"},
  {posterPath:"finance/accounts",destination:"/finance?view=accounts",family:"legacy",status:"mapped"},
  {posterPath:"finance/categories",destination:"/finance?view=categories",family:"legacy",status:"mapped"},
  {posterPath:"finance/pnl",destination:"/finance?view=pnl",family:"legacy",status:"mapped"},
  {posterPath:"menu",destination:"/catalog",family:"legacy",status:"verified"},
  {posterPath:"menu/product_form",destination:"/catalog/new",family:"legacy",status:"verified"},
  {posterPath:"dishes",destination:"/recipes",family:"legacy",status:"verified"},
  {posterPath:"dish_form",destination:"/recipes?create=dish",family:"legacy",status:"verified"},
  {posterPath:"prepack",destination:"/catalog?type=semi_finished",family:"legacy",status:"mapped"},
  {posterPath:"ingredients",destination:"/catalog?type=ingredient",family:"legacy",status:"mapped"},
  {posterPath:"menu/foodcost_control",destination:"/recipes?view=foodcost",family:"legacy",status:"mapped"},
  {posterPath:"menu/categories_products",destination:"/catalog?view=categories",family:"legacy",status:"mapped"},
  {posterPath:"menu/categories_ingredients",destination:"/catalog?view=ingredient-categories",family:"legacy",status:"mapped"},
  {posterPath:"workshops",destination:"/workshops",family:"legacy",status:"mapped"},
  {posterPath:"calculations",destination:"/inventory",family:"legacy",status:"mapped"},
  {posterPath:"calculations/supply",destination:"/inventory?tab=supply",family:"legacy",status:"verified"},
  {posterPath:"calculations/supply/form",destination:"/inventory?tab=supply&create=1",family:"legacy",status:"verified"},
  {posterPath:"calculations/moving",destination:"/inventory?tab=moving",family:"legacy",status:"mapped"},
  {posterPath:"calculations/waste",destination:"/inventory?tab=waste",family:"modern",status:"verified"},
  {posterPath:"calculations/waste/form",destination:"/inventory?tab=waste&create=1",family:"modern",status:"mapped"},
  {posterPath:"calculations/wastes_reasons",destination:"/inventory?tab=waste&view=reasons",family:"modern",status:"mapped"},
  {posterPath:"calculations/reports",destination:"/inventory?tab=history",family:"legacy",status:"mapped"},
  {posterPath:"calculations/inventory",destination:"/inventory?tab=inventory",family:"legacy",status:"mapped"},
  {posterPath:"calculations/suppliers",destination:"/inventory?tab=suppliers",family:"legacy",status:"mapped"},
  {posterPath:"calculations/storages",destination:"/settings?view=warehouses",family:"legacy",status:"mapped"},
  {posterPath:"calculations/packing",destination:"/production?view=packing",family:"legacy",status:"mapped"},
  {posterPath:"marketing/clients",destination:"/customers",family:"legacy",status:"mapped"},
  {posterPath:"marketing/groups",destination:"/customers?view=groups",family:"legacy",status:"mapped"},
  {posterPath:"marketing/loyalty",destination:"/customers?view=loyalty",family:"legacy",status:"verified"},
  {posterPath:"marketing/nodiscount",destination:"/customers?view=exceptions",family:"legacy",status:"mapped"},
  {posterPath:"marketing/promotions",destination:"/customers?view=promotions",family:"legacy",status:"mapped"},
  {posterPath:"access/employees",destination:"/employees",family:"modern",status:"verified"},
  {posterPath:"access/employees/invites",destination:"/employees?view=invites",family:"modern",status:"mapped"},
  {posterPath:"access/staff/add_staff",destination:"/employees?create=1",family:"modern",status:"mapped"},
  {posterPath:"access/user_sessions",destination:"/employees?view=sessions",family:"modern",status:"mapped"},
  {posterPath:"access/role_listing",destination:"/employees?view=roles",family:"modern",status:"mapped"},
  {posterPath:"access/pos",destination:"/settings?view=registers",family:"legacy",status:"mapped"},
  {posterPath:"access/places",destination:"/settings?view=locations",family:"legacy",status:"mapped"},
  {posterPath:"access/integration",destination:"/settings?view=integrations",family:"legacy",status:"mapped"},
  {posterPath:"applications",destination:"/settings?view=applications",family:"legacy",status:"mapped"},
  {posterPath:"applications/sendpulse",destination:"/settings?view=sendpulse",family:"legacy",status:"mapped"},
  {posterPath:"applications/print-my-recipes",destination:"/recipes?view=print",family:"legacy",status:"mapped"},
  {posterPath:"applications/poster-ai-assistant",destination:"/settings?view=assistant",family:"legacy",status:"mapped"},
  {posterPath:"settings",destination:"/settings",family:"legacy",status:"mapped"},
  {posterPath:"settings/payments",destination:"/settings?view=subscription",family:"legacy",status:"mapped"},
  {posterPath:"settings/order_sources",destination:"/settings?view=orders",family:"legacy",status:"mapped"},
  {posterPath:"settings/delivery",destination:"/settings?view=delivery",family:"legacy",status:"mapped"},
  {posterPath:"settings/security",destination:"/settings?view=security",family:"legacy",status:"mapped"},
  {posterPath:"settings/receipt",destination:"/settings?view=receipt",family:"legacy",status:"verified"},
  {posterPath:"settings/payments",destination:"/settings?view=payments",family:"legacy",status:"mapped"},
];

export const manageRoutes=routes;

function matches(pattern:string,path:string){
  const expected=pattern.split("/");
  const actual=path.split("/");
  return expected.length===actual.length&&expected.every((part,index)=>part.startsWith(":")||part===actual[index]);
}

export function resolveManageRoute(segments:string[]){
  const path=segments.map(decodeURIComponent).join("/");
  return routes.find(route=>matches(route.posterPath,path));
}
