import type { Invoice, Shop } from "./types"
import {
  dateTime,
  formatINR,
  lineDiscountPaise,
  qtyLabel,
  unitPriceLabel,
} from "./billing"

export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export async function invoicePdf(invoices: readonly Invoice[], fallback: Shop) {
  const { jsPDF } = await import("jspdf")
  const pdf = new jsPDF({ format: "a4", compress: true })
  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("PDF rendering is unavailable in this browser.")
  const context = ctx
  const ink = "#162d23"
  let y = 0

  function text(
    value: string,
    x: number,
    baseline: number,
    width: number,
    size = 10,
    bold = false,
    align: "left" | "right" = "left"
  ) {
    if (!value) return
    pdf.setFont("helvetica", bold ? "bold" : "normal")
    pdf.setFontSize(size)
    pdf.setTextColor(ink)
    if (/^[ -~]+$/.test(value)) {
      const scaledSize = Math.min(size, (width / pdf.getTextWidth(value)) * size)
      pdf.setFontSize(scaledSize)
      pdf.text(value, x, baseline, { align })
      return
    }

    // Canvas shapes the rupee sign and customer names across writing systems.
    const pixelsPerMm = 10
    canvas.width = Math.ceil(width * pixelsPerMm)
    canvas.height = Math.ceil(size * 0.55 * pixelsPerMm)
    const ascent = size * 0.36 * pixelsPerMm
    context.font = `${bold ? "bold " : ""}${ascent}px sans-serif`
    context.textAlign = align
    context.fillStyle = ink
    context.fillText(value, align === "right" ? canvas.width : 0, ascent, canvas.width)
    pdf.addImage(canvas.toDataURL("image/png"), "PNG",
      align === "right" ? x - width : x, baseline - ascent / pixelsPerMm,
      canvas.width / pixelsPerMm, canvas.height / pixelsPerMm, undefined, "FAST")
  }

  function rule(at: number) {
    pdf.setDrawColor("#ccd9d2")
    pdf.line(14, at, 196, at)
  }

  function tableHeader() {
    pdf.setFillColor("#edf3ef")
    pdf.rect(14, y, 182, 9, "F")
    text("Item", 17, y + 6, 67, 9, true)
    text("Quantity", 109, y + 6, 22, 9, true, "right")
    text("Unit price", 143, y + 6, 32, 9, true, "right")
    text("Discount", 166, y + 6, 21, 9, true, "right")
    text("Amount", 193, y + 6, 25, 9, true, "right")
    y += 9
  }

  function continuation(invoice: Invoice) {
    pdf.addPage()
    text(`Tax invoice ${invoice.number} (continued)`, 14, 20, 182, 12, true)
    y = 28
  }

  for (const [index, invoice] of invoices.entries()) {
    if (index) pdf.addPage()
    const shop = invoice.shop ?? fallback
    text(shop.name, 14, 21, 98, 17, true)
    text("TAX INVOICE", 196, 19, 79, 10, true, "right")
    text(invoice.number, 196, 26, 79, 14, true, "right")
    text(dateTime(invoice.createdAt), 196, 32, 79, 9, false, "right")

    const address = pdf.splitTextToSize(shop.address || "", 96, { fontSize: 9 }) as string[]
    address.forEach((line, i) => text(line, 14, 29 + i * 4.5, 96, 9))
    y = 31 + address.length * 4.5
    for (const detail of [shop.phone, shop.email, shop.gstin && `GSTIN ${shop.gstin}`]) {
      if (!detail) continue
      text(detail, 14, y, 98, 9)
      y += 5
    }
    y = Math.max(y + 2, 43)
    rule(y)
    y += 8

    text("BILL TO", 14, y, 90, 9, true)
    text("PAYMENT", 196, y, 79, 9, true, "right")
    text(invoice.customerName, 14, y + 6, 96, 13, true)
    text(shop.upiId ? `UPI: ${shop.upiId}` : "Cash", 196, y + 6, 79, 9, false, "right")
    y += 11
    for (const detail of [invoice.customerPhone, invoice.customerEmail]) {
      if (!detail) continue
      text(detail, 14, y, 96, 9)
      y += 5
    }

    y += 4
    tableHeader()
    pdf.setFontSize(10)
    for (const item of invoice.items) {
      const nameLines = pdf.splitTextToSize(item.name, 68, { fontSize: 10 }) as string[]
      const rowHeight = Math.max(9, nameLines.length * 4.5 + 4)
      if (y + rowHeight > 272) {
        continuation(invoice)
        tableHeader()
      }
      const discount = lineDiscountPaise(item.lineTotalPaise, item.discountPercent)
      nameLines.forEach((name, i) => text(name, 17, y + 6 + i * 4.5, 68))
      text(qtyLabel(item.quantity, item.unit), 109, y + 6, 22, 9, false, "right")
      text(unitPriceLabel(item.unitPricePaise, item.productUnit), 143, y + 6, 32, 9, false, "right")
      text(discount ? formatINR(discount) : "-", 166, y + 6, 21, 9, false, "right")
      text(formatINR(item.lineTotalPaise - discount), 193, y + 6, 25, 9, true, "right")
      y += rowHeight
      rule(y)
    }

    if (y > 235) continuation(invoice)
    y += 10
    const totals = [
      ["Subtotal", formatINR(invoice.subtotalPaise)],
      ["Discount", `−${formatINR(invoice.discountPaise)}`],
      [`${invoice.taxLabel} (${invoice.taxPercent}%)`, formatINR(invoice.taxPaise)],
    ]
    for (const [label, amount] of totals) {
      text(label, 112, y, 48)
      text(amount, 193, y, 32, 10, false, "right")
      y += 6
    }
    pdf.setFillColor("#edf3ef")
    pdf.rect(109, y - 2, 87, 11, "F")
    text("Grand total", 112, y + 5, 46, 11, true)
    text(formatINR(invoice.totalPaise), 193, y + 5, 33, 12, true, "right")
  }

  const pageCount = pdf.getNumberOfPages()
  for (let page = 1; page <= pageCount; page++) {
    pdf.setPage(page)
    text(`Page ${page} of ${pageCount}`, 196, 284, 80, 8, false, "right")
  }
  return pdf
}
