import { PDFDocument, StandardFonts, rgb, type Color, type PDFFont, type PDFPage } from "pdf-lib";

export const hex = (code: string): Color => {
  const value = Number.parseInt(code.slice(1), 16);
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
};

export const mm = (value: number): number => (value * 72) / 25.4;

export const INK = hex("#191919");
export const MUTED = hex("#666666");
const GRID = hex("#e2e2e2");
const BAND = hex("#f3f3f3");

/** A4. */
const SHORT = mm(210);
const LONG = mm(297);
export const LEFT = mm(16);
const BOTTOM = mm(18);

type Align = "left" | "right" | "center";

interface TextStyle {
  size?: number;
  bold?: boolean;
  color?: Color;
  align?: Align;
}

/** `detail` follows the main text in grey, as far as it fits. */
export type Cell = string | { text: string; detail: string };

export interface Column {
  title: string;
  /** In proportion to the other columns. */
  width: number;
  align?: Align;
}

export interface Table {
  columns: Column[];
  rows: Cell[][];
  total?: Cell[];
  size?: number;
  rowHeight?: number;
  /** The colour that marks each row in the charts, by the text of its first cell. */
  colors?: Record<string, Color>;
  /** Rows that stand out, by their position, such as a category above its subcategories. */
  heads?: ReadonlySet<number>;
  /** Rows that hang from the one above, and stay with it in the same page. */
  nested?: ReadonlySet<number>;
  /** When it would be too wide for what it has to say. */
  width?: number;
}

/** Draws on A4 pages from top to bottom, starting a new one when there is no room. */
export class Sheet {
  /** Where the next thing goes. */
  y = 0;
  right = 0;
  /** The width between the margins. */
  content = 0;
  private height = 0;
  private top = 0;
  private page!: PDFPage;
  private readonly regularWidths = new Map<string, number>();
  private readonly boldWidths = new Map<string, number>();
  private title = "";
  private subtitle = "";

  private constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly drawable: ReadonlySet<number>,
    private readonly footer: string,
  ) {}

  static async create(title: string, footer: string): Promise<Sheet> {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    doc.setLanguage("es");
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    return new Sheet(doc, regular, bold, new Set(regular.getCharacterSet()), footer);
  }

  /** Numbers the pages and returns the file. */
  async save(): Promise<Uint8Array> {
    const pages = this.doc.getPages();
    pages.forEach((page, index) => {
      this.page = page;
      this.text(LEFT, mm(10), this.footer, { size: 7.5, color: MUTED });
      this.text(page.getWidth() - LEFT, mm(10), `Página ${index + 1} de ${pages.length}`, {
        size: 7.5,
        color: MUTED,
        align: "right",
      });
    });
    return this.doc.save();
  }

  startPage(title: string, subtitle: string, landscape = false): void {
    this.height = landscape ? SHORT : LONG;
    this.right = (landscape ? LONG : SHORT) - LEFT;
    this.content = this.right - LEFT;
    this.top = this.height - mm(38);
    this.title = title;
    this.subtitle = subtitle;
    this.addPage(subtitle);
  }

  private addPage(subtitle: string): void {
    this.page = this.doc.addPage([this.right + LEFT, this.height]);
    this.text(LEFT, this.height - mm(20), this.title, { size: 19, bold: true });
    this.text(LEFT, this.height - mm(26), this.fit(subtitle, this.content, 9.5), {
      size: 9.5,
      color: MUTED,
    });
    this.line(this.height - mm(29.5), INK, 0.8);
    this.y = this.top;
  }

  /** Goes on to a new page unless there is this much room left. */
  reserve(height: number): void {
    if (this.y - Math.min(height, this.top - BOTTOM) < BOTTOM - 0.01) {
      this.addPage(`${this.subtitle} · continuación`);
    }
  }

  // ------------------------------------------------------------------ text

  /** The PDF's own fonts only have the Western characters: the rest would make it fail. */
  private clean(text: string): string {
    let result = "";
    for (const character of text.replace(/\s+/g, " ").replaceAll("\u2212", "–")) {
      if (this.drawable.has(character.codePointAt(0)!)) result += character;
    }
    return result;
  }

  /**
   * Letter by letter: pdf-lib's own measure brings some pairs closer, like «AV»,
   * but then it draws them without doing so.
   */
  measure(text: string, size: number, bold = false): number {
    const font = bold ? this.bold : this.regular;
    const widths = bold ? this.boldWidths : this.regularWidths;
    let total = 0;
    for (const character of this.clean(text)) {
      let width = widths.get(character);
      if (width === undefined) {
        width = font.widthOfTextAtSize(character, 1);
        widths.set(character, width);
      }
      total += width;
    }
    return total * size;
  }

  text(x: number, y: number, content: string, style: TextStyle = {}): void {
    const { size = 8.5, bold = false, color = INK, align = "left" } = style;
    const text = this.clean(content);
    const width = align === "left" ? 0 : this.measure(text, size, bold);
    this.page.drawText(text, {
      x: align === "right" ? x - width : align === "center" ? x - width / 2 : x,
      y,
      size,
      font: bold ? this.bold : this.regular,
      color,
    });
  }

  /** Cuts a text that is too wide, with an ellipsis. */
  fit(text: string, width: number, size: number, bold = false): string {
    const clean = this.clean(text);
    if (this.measure(clean, size, bold) <= width) return clean;
    let end = clean.length;
    while (end > 0 && this.measure(`${clean.slice(0, end)}…`, size, bold) > width) end -= 1;
    return `${clean.slice(0, end).trimEnd()}…`;
  }

  /** A note in grey, in as many lines as it needs. */
  paragraph(text: string): void {
    const size = 8.5;
    let line = "";
    const lines: string[] = [];
    for (const word of text.split(" ")) {
      const longer = line ? `${line} ${word}` : word;
      if (this.measure(longer, size) > this.content && line) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    lines.push(line);
    this.reserve(lines.length * mm(4));
    for (const content of lines) {
      this.text(LEFT, this.y, content, { size, color: MUTED });
      this.y -= mm(4);
    }
    this.y -= mm(2.5);
  }

  /** The heading of a block that needs `height` below it, to keep both together. */
  heading(text: string, height: number, note?: string): void {
    this.reserve(height + mm(5.2));
    this.text(LEFT, this.y, text, { size: 11.5, bold: true });
    if (note) this.text(this.right, this.y, note, { size: 8, color: MUTED, align: "right" });
    this.y -= mm(5.2);
  }

  /** The main figures, side by side. */
  figures(items: { label: string; value: string; note?: string }[]): void {
    const width = this.content / items.length;
    const size = items.length > 4 ? 12 : 14.5;
    const notes = items.some(({ note }) => note);
    items.forEach(({ label, value, note }, index) => {
      const x = LEFT + index * width;
      this.text(x, this.y, this.fit(label, width - 4, 8.5), { color: MUTED });
      this.text(x, this.y - mm(6.5), value, { size, bold: true });
      if (note) {
        const shown = this.fit(note, width - 4, 8);
        this.text(x, this.y - mm(11.5), shown, { size: 8, color: MUTED });
      }
    });
    this.y -= mm(notes ? 21 : 15);
  }

  // ------------------------------------------------------------------ shapes

  line(
    y: number,
    color = GRID,
    thickness = 0.5,
    from = LEFT,
    to = this.right,
    dashArray?: number[],
  ): void {
    this.page.drawLine({ start: { x: from, y }, end: { x: to, y }, thickness, color, dashArray });
  }

  /** A line through several points. */
  path(points: [number, number][], color: Color, thickness: number): void {
    if (points.length < 2) return;
    // In a path the vertical axis goes down.
    const path = points.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(" L");
    this.page.drawSvgPath(`M${path}`, { x: 0, y: 0, borderColor: color, borderWidth: thickness });
  }

  /** With a white edge, to tell apart the ones that are close. */
  dot(x: number, y: number, color: Color): void {
    this.page.drawCircle({ x, y, size: 3.9, color: hex("#ffffff") });
    this.page.drawCircle({ x, y, size: 2.9, color });
  }

  rectangle(x: number, y: number, width: number, height: number, color: Color): void {
    if (width > 0 && height > 0) this.page.drawRectangle({ x, y, width, height, color });
  }

  /** A column of a chart: straight on its base, rounded at its end. */
  column(x: number, y: number, width: number, height: number, color: Color): void {
    if (height <= 0) return;
    const r = Math.min(2.2, height / 2, width / 2);
    const path = `M0,${height} L0,${r} Q0,0 ${r},0 L${width - r},0 Q${width},0 ${width},${r} L${width},${height} Z`;
    this.page.drawSvgPath(path, { x, y: y + height, color });
  }

  /** What each colour means. */
  legend(items: [string, Color][]): void {
    let x = LEFT;
    for (const [name, color] of items) {
      this.rectangle(x, this.y, mm(2.6), mm(2.6), color);
      this.text(x + mm(3.8), this.y + mm(0.3), name, { size: 8, color: MUTED });
      x += this.measure(name, 8) + mm(9);
    }
    this.y -= mm(6);
  }

  // ------------------------------------------------------------------ table

  static tableHeight({ rows, total, rowHeight = mm(5.1) }: Table): number {
    return (rows.length + 1 + (total ? 1 : 0)) * rowHeight + mm(0.6);
  }

  /** A long table goes on in the next page, with its heading again. */
  table(table: Table): void {
    const { rows, total, size = 8.5, rowHeight = mm(5.1), colors, heads, nested } = table;
    const content = Math.min(table.width ?? this.content, this.content);
    const end = LEFT + content;
    const all = table.columns.reduce((sum, { width }) => sum + width, 0);
    const columns = table.columns.map((column) => ({
      ...column,
      width: (column.width * content) / all,
    }));

    const drawRow = (cells: Cell[], bold: boolean, color: Color, indent = 0) => {
      let x = LEFT;
      columns.forEach(({ width, align = "left" }, index) => {
        const cell = cells[index] ?? "";
        const swatch = index > 0 ? 0 : colors ? mm(4.6) : indent;
        const room = width - swatch - 6;
        if (typeof cell !== "string") {
          const main = this.fit(cell.text, room, size, bold);
          this.text(x + swatch + 1, this.y, main, { size, bold, color });
          const used = this.measure(main, size, bold) + 4;
          if (cell.detail && room - used > mm(14)) {
            this.text(x + swatch + 1 + used, this.y, this.fit(cell.detail, room - used, size - 0.8), {
              size: size - 0.8,
              color: MUTED,
            });
          }
        } else if (align === "right") {
          // A figure is never cut: it gets smaller.
          const natural = this.measure(cell, size, bold);
          const fitted = natural > width - 2 ? (size * (width - 2)) / natural : size;
          this.text(x + width - 1, this.y, cell, { size: fitted, bold, color, align });
        } else {
          if (swatch && colors?.[cell]) {
            this.rectangle(x + 1, this.y + mm(0.1), mm(2.6), mm(2.6), colors[cell]);
          }
          this.text(x + swatch + 1, this.y, this.fit(cell, room, size, bold), { size, bold, color });
        }
        x += width;
      });
    };
    const header = () => {
      drawRow(
        columns.map(({ title }) => title),
        true,
        MUTED,
      );
      this.line(this.y - mm(1.7), INK, 0.6, LEFT, end);
      this.y -= rowHeight + mm(0.6);
    };

    header();
    rows.forEach((row, index) => {
      let needed = 1;
      if (!nested?.has(index)) while (nested?.has(index + needed)) needed += 1;
      // The total never goes alone to the next page.
      if (total && index + needed === rows.length) needed += 1;
      const room = this.top - BOTTOM - 2 * rowHeight;
      if (this.y - Math.min((needed - 1) * rowHeight, room) < BOTTOM) {
        this.addPage(`${this.subtitle} · continuación`);
        header();
      }
      const head = heads?.has(index) ?? false;
      if (head) this.rectangle(LEFT, this.y - mm(1.6), content, rowHeight, BAND);
      drawRow(row, head, INK, nested?.has(index) ? mm(3) : 0);
      this.line(this.y - mm(1.6), GRID, 0.5, LEFT, end);
      this.y -= rowHeight;
    });
    if (total) {
      this.line(this.y + rowHeight - mm(1.6), INK, 0.6, LEFT, end);
      drawRow(total, true, INK);
      this.y -= rowHeight;
    }
    this.y -= mm(3.6);
  }
}
