import { z } from "zod"
import { UNITS, PRIORITIES, PAYMENT_METHODS } from "../digivoice/types"

const name = z.string().trim().min(1).max(120)
const price = z.number().min(0).max(10000000).multipleOf(0.01)
const quantity = z.number().positive().max(1000000)
const percent = z.number().min(0).max(100)
const unit = z.enum(UNITS)
const product = name
export const VOICE_VIEWS = [
  "dashboard",
  "counter",
  "queue",
  "catalogue",
  "customers",
  "invoices",
  "settings",
  "insights",
] as const
export const VOICE_PANEL_MODES = ["assistant", "commands"] as const
export const VOICE_REPLY_LANGUAGES = ["auto", "en", "hi"] as const
const printableName = name.refine((value) =>
  Array.from(value).every((ch) => {
    const code = ch.charCodeAt(0)
    return code >= 32 && code !== 127
  })
)
export const shopSettingsFields = {
  name: printableName.optional(),
  ownerName: printableName.optional(),
  address: printableName.optional(),
  email: z.email().max(120).optional(),
  phone: name
    .regex(/^\+?[0-9 ()-]{7,25}$/)
    .refine((value) => {
      const digits = value.replace(/[^0-9]/g, "").length
      return digits >= 7 && digits <= 15
    })
    .optional(),
  gstin: z
    .string()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]{3}$/)
    .optional(),
  upiId: z
    .string()
    .max(120)
    .regex(/^[a-z0-9_.-]{2,}@[a-z][a-z0-9.-]+$/i)
    .optional(),
  invoicePrefix: z
    .string()
    .regex(/^[A-Z0-9]{1,8}$/)
    .optional(),
  taxLabel: printableName.optional(),
  taxPercent: percent.optional(),
  notes: name.optional(),
  maxActiveCarts: z.int().min(1).max(50).optional(),
}
const method = z.enum(PAYMENT_METHODS)
const invoice = name.describe(
  "Exact invoice number, or current for an invoice just generated"
)
const payment = z.strictObject({
  method,
  amount: price.positive(),
  reference: name.optional(),
})
function tool<N extends string, S extends z.ZodRawShape>(
  id: N,
  description: string,
  fields: S
) {
  return z
    .strictObject({ tool: z.literal(id), ...fields })
    .describe(description)
}

export const operation = z.discriminatedUnion("tool", [
  tool("navigate", "Open an existing app screen, dikhao, kholo, jao", {
    view: z.enum(VOICE_VIEWS),
  }),
  tool(
    "navigate_back",
    "Return to the previous screen inside this app, not browser history",
    {}
  ),
  tool("open_voice_panel", "Open the Assistant or Commands panel mode", {
    mode: z.enum(VOICE_PANEL_MODES),
  }),
  tool("set_theme", "Change appearance, light or dark mode or follow system", {
    theme: z.enum(["light", "dark", "system"]),
  }),
  tool(
    "voice_preferences",
    "Change spoken replies or speech language on this browser only; only for an explicit preference request",
    {
      spoken: z.boolean().optional(),
      language: z.enum(VOICE_REPLY_LANGUAGES).optional(),
    }
  ),
  tool(
    "shop_settings",
    "Edit shop profile, owner name, dukaan, invoice settings or tax",
    shopSettingsFields
  ),
  tool(
    "create_product",
    "Create new inventory item with opening stock, naya saman, दाम",
    {
      name,
      price,
      unit,
      stock: z.number().min(0).max(1000000),
      cost: price.optional(),
      category: name.optional(),
      barcode: name.optional(),
      hsn: name.optional(),
      aliases: z.array(name).max(12).optional(),
      minimumStock: z.number().nonnegative().optional(),
      reorderLevel: z.number().nonnegative().optional(),
      supplier: name.optional(),
    }
  ),
  tool(
    "edit_product",
    "Change catalogue name, price, cost, category, aliases, HSN, reorder, seasonal demand, active status or barcode",
    {
      product,
      exactProductId: z.string().min(1).max(120).optional(),
      name: name.optional(),
      price: price.optional(),
      cost: price.optional(),
      category: name.optional(),
      aliases: z.array(name).max(12).optional(),
      hsn: name.optional(),
      supplier: name.optional(),
      active: z.boolean().optional(),
      barcode: name.optional(),
      minimumStock: z.number().nonnegative().optional(),
      reorderLevel: z.number().nonnegative().optional(),
      leadDays: z.int().min(0).max(365).optional(),
      seasonalPercent: z.int().min(1).max(500).optional(),
    }
  ),
  tool("stock", "Adjust inventory quantity, maal badhao, घटाओ", {
    product,
    unit,
    quantity: z.number().min(0).max(1000000),
    mode: z.enum(["add", "remove", "set"]),
  }),
  tool("receive_batch", "Receive dated batch with expiry and cost", {
    product,
    code: name,
    quantity,
    made: z.iso.date(),
    expiry: z.iso.date(),
    cost: price,
  }),
  tool("waste", "Discard damaged or expired stock", {
    product,
    code: name.optional(),
    quantity,
    unit: unit.optional(),
    reason: name,
  }),
  tool("customer", "Register a new customer, grahak", {
    name,
    phone: name.optional(),
    email: z.email().optional(),
  }),
  tool("open_cart", "Open existing or create named order, cart banao, ग्राहक", {
    customer: name,
    create: z.boolean(),
  }),
  tool("cart_details", "Rename active cart, edit customer details or notes", {
    customerName: name.optional(),
    customerEmail: z.email().optional(),
    customerPhone: name.optional(),
    notes: name.optional(),
  }),
  tool(
    "cart_item",
    "Add, set quantity or remove a product on active cart, jodo, hatao, जोड़ो",
    {
      product,
      mode: z.enum(["add", "set", "remove"]),
      order: z.string().regex(/^ORD-[0-9]{4,12}$/i).optional(),
      quantity: quantity.optional(),
      unit: unit.optional(),
    }
  ),
  tool("discount", "Percent off active bill or one product, chhoot", {
    product: name.optional(),
    percent,
  }),
  tool(
    "cart_status",
    "Hold, resume, cancel/remove, mark ready, priority or delivery stage of current or named order",
    {
      order: name.optional(),
      status: z
        .enum(["DRAFT", "PENDING", "ON_HOLD", "READY", "CANCELLED"])
        .optional(),
      priority: z.enum(PRIORITIES).optional(),
      delivery: z.enum(["Preparing", "Dispatched", "Delivered"]).optional(),
    }
  ),
  tool(
    "checkout",
    "Generate an invoice for the active cart or an explicitly named order. Leave unpaid amount on credit",
    {
      order: name.describe("Exact existing order code or full customer name, only if explicitly named").optional(),
      payments: z.array(payment).max(4),
    }
  ),
  tool("payment", "Collect customer dues or apply a receipt to one exact invoice; never infer a payment", {
    customer: name.describe("Customer name or phone. Required when no invoice is specified").optional(),
    invoice: invoice.optional(),
    ...payment.shape,
  }),
  tool("return_item", "Return a full invoice line and record refund", {
    invoice,
    product,
    reason: name,
    method,
  }),
  tool("task", "Add, complete or remove a queue task or reminder", {
    title: name,
    mode: z.enum(["add", "complete", "remove"]),
    priority: z.enum(PRIORITIES).optional(),
    due: name.optional(),
  }),
  tool("expense", "Record expense, kharcha", {
    description: name,
    amount: price.positive(),
  }),
  tool("close_day", "Reconcile cash drawer, day closing", {
    opening: price,
    payouts: price,
    counted: price,
  }),
  tool("invoice_file", "Download PDF or open invoice email draft", {
    invoice,
    mode: z.enum(["pdf", "email"]),
  }),
  tool("export_records", "Download JSON records", {
    section: z.enum([
      "invoices",
      "products",
      "orders",
      "customers",
      "payments",
      "expenses",
    ]),
  }),
  tool(
    "report",
    "Read live shop report, sales, profit, stock, due, purchase history, pending, expiry, reorder, briefing",
    {
      topic: z.enum([
        "sales",
        "profit",
        "stock",
        "low_stock",
        "out_of_stock",
        "valuation",
        "forecast",
        "dues",
        "customer_history",
        "orders",
        "briefing",
        "expiry",
        "reorder",
        "tasks",
        "cart",
        "expenses",
      ]),
      query: name.optional(),
      period: z.enum(["today", "yesterday", "week", "month", "all"]).optional(),
    }
  ),
  tool(
    "clarify",
    "Request missing information without performing any actions",
    { question: z.string().trim().min(1).max(300) }
  ),
])
export type Operation = z.infer<typeof operation>
export const planSchema = z.array(operation).min(1).max(12)
export const readOnly = (op: Operation) =>
  [
    "navigate",
    "navigate_back",
    "open_voice_panel",
    "set_theme",
    "voice_preferences",
    "report",
    "clarify",
  ].includes(op.tool)
