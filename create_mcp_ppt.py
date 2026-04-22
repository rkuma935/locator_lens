"""
create_mcp_ppt.py — MCP Presentation for Rohan Kumar / Intraedge / AMEX Project
8 slides: 1 Title + 6 MCP concept slides (diagrams/flowcharts) + 1 What I'm Building
"""
from pptx import Presentation
from pptx.util import Inches, Pt, Emu
from pptx.dml.color import RGBColor
from pptx.enum.text import PP_ALIGN
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.oxml.ns import qn
from pptx.oxml import parse_xml
import lxml.etree as etree

# ── Intraedge Brand Palette ──────────────────────────────────────────────────
NAVY    = RGBColor(0x09, 0x1D, 0x50)   # primary dark background
RED     = RGBColor(0xF3, 0x27, 0x35)   # primary accent / highlight
BLUE    = RGBColor(0x13, 0xA7, 0xE1)   # secondary accent
YELLOW  = RGBColor(0xFE, 0xCD, 0x00)   # accent
ORANGE  = RGBColor(0xF1, 0x8A, 0x00)   # accent
LIME    = RGBColor(0xC2, 0xD6, 0x00)   # accent
DARK    = RGBColor(0x1D, 0x25, 0x2B)   # card / panel background
DGRAY   = RGBColor(0x4D, 0x54, 0x5B)   # subtle border / secondary text
LGRAY   = RGBColor(0xDB, 0xE2, 0xEA)   # light text / subtext
WHITE   = RGBColor(0xFF, 0xFF, 0xFF)

W = Inches(13.333)
H = Inches(7.5)


# ── Presentation setup ───────────────────────────────────────────────────────
prs = Presentation()
prs.slide_width  = W
prs.slide_height = H
blank = prs.slide_layouts[6]   # completely blank layout


# ── Helpers ──────────────────────────────────────────────────────────────────

def bg(slide, color=NAVY):
    fill = slide.background.fill
    fill.solid()
    fill.fore_color.rgb = color


def add_rect(slide, l, t, w, h, fill_clr, line_clr=None, radius=True):
    from pptx.enum.shapes import MSO_SHAPE
    shape_type = MSO_SHAPE.ROUNDED_RECTANGLE if radius else MSO_SHAPE.RECTANGLE
    sh = slide.shapes.add_shape(shape_type, Inches(l), Inches(t), Inches(w), Inches(h))
    sh.fill.solid()
    sh.fill.fore_color.rgb = fill_clr
    if line_clr:
        sh.line.color.rgb = line_clr
        sh.line.width = Pt(1.5)
    else:
        sh.line.fill.background()
    return sh


def add_text(slide, l, t, w, h, text, size=16, color=WHITE, bold=False,
             align=PP_ALIGN.LEFT, font="Calibri", italic=False):
    box = slide.shapes.add_textbox(Inches(l), Inches(t), Inches(w), Inches(h))
    tf = box.text_frame
    tf.word_wrap = True
    p = tf.paragraphs[0]
    p.text = text
    p.font.size = Pt(size)
    p.font.color.rgb = color
    p.font.bold = bold
    p.font.italic = italic
    p.font.name = font
    p.alignment = align
    return box


def labeled_box(slide, l, t, w, h, title, subtitle="", fill=DARK,
                title_clr=WHITE, sub_clr=LGRAY, title_sz=14, sub_sz=11,
                border_clr=DGRAY):
    sh = add_rect(slide, l, t, w, h, fill, border_clr)
    tf = sh.text_frame
    tf.word_wrap = True
    tf.margin_left  = Inches(0.18)
    tf.margin_top   = Inches(0.14)
    tf.margin_right = Inches(0.1)
    p = tf.paragraphs[0]
    p.text = title
    p.font.size  = Pt(title_sz)
    p.font.color.rgb = title_clr
    p.font.bold  = True
    p.font.name  = "Calibri"
    p.alignment  = PP_ALIGN.CENTER
    if subtitle:
        p2 = tf.add_paragraph()
        p2.text = subtitle
        p2.font.size  = Pt(sub_sz)
        p2.font.color.rgb = sub_clr
        p2.font.name  = "Calibri"
        p2.alignment  = PP_ALIGN.CENTER
    return sh


def arrow_right(slide, l, t, w=0.5, h=0.25, color=DGRAY):
    from pptx.enum.shapes import MSO_SHAPE
    sh = slide.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW,
                                Inches(l), Inches(t), Inches(w), Inches(h))
    sh.fill.solid()
    sh.fill.fore_color.rgb = color
    sh.line.fill.background()
    return sh


def arrow_down(slide, l, t, h=0.3, color=DGRAY):
    from pptx.enum.shapes import MSO_SHAPE
    sh = slide.shapes.add_shape(MSO_SHAPE.DOWN_ARROW,
                                Inches(l), Inches(t), Inches(0.25), Inches(h))
    sh.fill.solid()
    sh.fill.fore_color.rgb = color
    sh.line.fill.background()
    return sh


def top_bar(slide, title, subtitle=""):
    """Intraedge-style red top bar with slide title."""
    bar = add_rect(slide, 0, 0, 13.333, 1.1, RED, radius=False)
    add_text(slide, 0.4, 0.08, 12, 0.55, title,
             size=30, color=WHITE, bold=True, font="Calibri")
    if subtitle:
        add_text(slide, 0.4, 0.65, 12, 0.4, subtitle,
                 size=14, color=RGBColor(0xFF, 0xCC, 0xCC), font="Calibri")


def logo_placeholder(slide):
    """Bottom-right logo placeholder."""
    add_text(slide, 10.5, 6.9, 2.6, 0.5,
             "[ INTRAEDGE LOGO ]",
             size=9, color=DGRAY, align=PP_ALIGN.RIGHT, italic=True)


def step_number(slide, l, t, num, color=RED):
    """Circled step number."""
    sh = add_rect(slide, l, t, 0.38, 0.38, color, radius=True)
    tf = sh.text_frame
    tf.margin_top = Inches(0.04)
    p = tf.paragraphs[0]
    p.text = str(num)
    p.font.size  = Pt(16)
    p.font.bold  = True
    p.font.color.rgb = WHITE
    p.font.name  = "Calibri"
    p.alignment  = PP_ALIGN.CENTER


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 1 — TITLE
# ════════════════════════════════════════════════════════════════════════════
s1 = prs.slides.add_slide(blank)
bg(s1, NAVY)

# Full-width red bar at top
add_rect(s1, 0, 0, 13.333, 0.18, RED, radius=False)

# Left dark panel
add_rect(s1, 0, 0.18, 5.5, 7.32, DARK, radius=False)

# Right navy panel already navy from bg

# Intraedge logo placeholder (top-left on dark panel)
add_text(s1, 0.35, 0.35, 4.5, 0.55,
         "[ INTRAEDGE LOGO ]",
         size=11, color=DGRAY, italic=True)

# Decorative red vertical accent bar
add_rect(s1, 5.35, 0.18, 0.15, 7.32, RED, radius=False)

# Title on right panel — shows both topics
add_text(s1, 5.7, 1.1, 7.3, 1.0,
         "MCP",
         size=60, color=RED, bold=True, font="Calibri")
add_text(s1, 5.7, 2.0, 7.3, 0.85,
         "& LOCATORLENS",
         size=38, color=BLUE, bold=True, font="Calibri")
add_text(s1, 5.7, 2.85, 7.3, 0.45,
         "MODEL CONTEXT PROTOCOL  ·  VS Code Extension",
         size=14, color=LGRAY, font="Calibri")
add_text(s1, 5.7, 3.35, 7.3, 0.5,
         "AI-Powered Test Automation & Developer Tooling",
         size=14, color=YELLOW, font="Calibri")

# Divider line
add_rect(s1, 5.7, 4.0, 7.2, 0.04, DGRAY, radius=False)

# Presenter info on right
add_text(s1, 5.7, 4.2, 7.2, 0.4,
         "Rohan Kumar",
         size=20, color=WHITE, bold=True, font="Calibri")
add_text(s1, 5.7, 4.65, 7.2, 0.35,
         "Senior Software Engineer",
         size=14, color=LGRAY, font="Calibri")
add_text(s1, 5.7, 5.05, 7.2, 0.35,
         "Intraedge  |  AMEX Project",
         size=14, color=YELLOW, font="Calibri", bold=True)

# Summary bullets on left panel
add_text(s1, 0.35, 1.2, 4.7, 0.45,
         "WHAT THIS COVERS",
         size=12, color=RED, bold=True, font="Calibri")
topics = [
    "What is MCP",
    "How it works",
    "MCP Architecture",
    "Communication Protocol",
    "Building an MCP Server",
    "Real-World Example",
    "What I'm Building",
    "Hello World VS Code Ext",
    "LocatorLens Extension",
]
for i, t in enumerate(topics):
    add_rect(s1, 0.35, 1.75 + i * 0.73, 0.12, 0.28, RED, radius=True)
    add_text(s1, 0.57, 1.72 + i * 0.73, 4.5, 0.35,
             t, size=13, color=LGRAY, font="Calibri")


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 2 — WHAT IS MCP?
# ════════════════════════════════════════════════════════════════════════════
s2 = prs.slides.add_slide(blank)
bg(s2, NAVY)
top_bar(s2, "WHAT IS MCP?", "Model Context Protocol — the universal connector for AI")
logo_placeholder(s2)

# Central concept: 3-column layout
# Left: AI Model
labeled_box(s2, 0.4, 1.4, 3.0, 1.8,
            "AI MODEL",
            "Claude / GPT / Gemini\nKnows language\nCan reason & plan",
            fill=DARK, title_clr=BLUE, sub_clr=LGRAY, title_sz=16)

# Arrow right
arrow_right(s2, 3.55, 2.15, 0.9, 0.35, YELLOW)
add_text(s2, 3.52, 2.55, 1.0, 0.3, "sends\nrequest", size=9, color=LGRAY,
         align=PP_ALIGN.CENTER)

# Center: MCP (big)
sh_mcp = add_rect(s2, 4.6, 1.3, 4.1, 2.0, RED)
tf = sh_mcp.text_frame
tf.margin_top = Inches(0.15)
p = tf.paragraphs[0]
p.text = "MCP"
p.font.size = Pt(40)
p.font.bold = True
p.font.color.rgb = WHITE
p.font.name = "Calibri"
p.alignment = PP_ALIGN.CENTER
p2 = tf.add_paragraph()
p2.text = "Model Context Protocol"
p2.font.size = Pt(13)
p2.font.color.rgb = RGBColor(0xFF,0xCC,0xCC)
p2.font.name = "Calibri"
p2.alignment = PP_ALIGN.CENTER
p3 = tf.add_paragraph()
p3.text = "Standard bridge between\nAI models and external tools"
p3.font.size = Pt(11)
p3.font.color.rgb = RGBColor(0xFF,0xEE,0xEE)
p3.font.name = "Calibri"
p3.alignment = PP_ALIGN.CENTER

# Arrow right
arrow_right(s2, 8.85, 2.15, 0.9, 0.35, YELLOW)
add_text(s2, 8.82, 2.55, 1.0, 0.3, "calls\ntools", size=9, color=LGRAY,
         align=PP_ALIGN.CENTER)

# Right: Tools
labeled_box(s2, 9.9, 1.4, 3.0, 1.8,
            "TOOLS & RESOURCES",
            "Browsers · Files · APIs\nDatabases · Services\nAnything programmable",
            fill=DARK, title_clr=LIME, sub_clr=LGRAY, title_sz=14)

# Bottom: key insight row
add_text(s2, 0.4, 3.55, 12.5, 0.35,
         "The Analogy:",
         size=15, color=WHITE, bold=True)

analogy_items = [
    ("USB-C Port", "One standard,\nany device", BLUE),
    ("HTTP", "Web apps talk to\nany browser", ORANGE),
    ("MCP", "AI models connect\nto any tool", RED),
]
for i, (label, desc, clr) in enumerate(analogy_items):
    x = 0.4 + i * 4.2
    sh = add_rect(s2, x, 4.0, 3.9, 1.3, DARK, DGRAY)
    tf = sh.text_frame
    tf.margin_top = Inches(0.12)
    p = tf.paragraphs[0]
    p.text = label
    p.font.size = Pt(18)
    p.font.bold = True
    p.font.color.rgb = clr
    p.font.name = "Calibri"
    p.alignment = PP_ALIGN.CENTER
    p2 = tf.add_paragraph()
    p2.text = desc
    p2.font.size = Pt(12)
    p2.font.color.rgb = LGRAY
    p2.font.name = "Calibri"
    p2.alignment = PP_ALIGN.CENTER

add_text(s2, 0.4, 5.55, 12.5, 0.5,
         "Without MCP: AI can only chat.    |    With MCP: AI can ACT — browse, read files, write code, run tests.",
         size=14, color=YELLOW, bold=True, align=PP_ALIGN.CENTER)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 3 — HOW MCP WORKS (Protocol Flow)
# ════════════════════════════════════════════════════════════════════════════
s3 = prs.slides.add_slide(blank)
bg(s3, NAVY)
top_bar(s3, "HOW MCP WORKS", "Request → Route → Execute → Respond")
logo_placeholder(s3)

# Participants (top row)
participants = [
    ("HOST APP\n(VS Code /\nClaude Desktop)", DARK, BLUE),
    ("MCP\nCLIENT", DARK, RED),
    ("MCP\nSERVER", DARK, RED),
    ("TOOL\n(Browser / File\n/ API)", DARK, LIME),
]
px = [0.3, 3.3, 7.0, 10.5]
pw = 2.7
for i, (label, fill, clr) in enumerate(participants):
    sh = add_rect(s3, px[i], 1.25, pw, 0.9, fill, clr)
    tf = sh.text_frame
    tf.margin_top = Inches(0.08)
    p = tf.paragraphs[0]
    p.text = label
    p.font.size  = Pt(12)
    p.font.bold  = True
    p.font.color.rgb = clr
    p.font.name  = "Calibri"
    p.alignment  = PP_ALIGN.CENTER

# Vertical lifelines
for xi in px:
    cx = xi + pw / 2
    line = add_rect(s3, cx - 0.015, 2.15, 0.03, 4.6, DGRAY, radius=False)

# Message flows (horizontal arrows with labels)
flows = [
    # (from_x_idx, to_x_idx, y, label, color, direction)
    (0, 1, 2.4,  "User prompt / tool call request", BLUE,   "right"),
    (1, 2, 2.95, "JSON-RPC: tools/call",             RED,    "right"),
    (2, 3, 3.5,  "Execute: run tool logic",           LIME,   "right"),
    (3, 2, 4.05, "Tool result / data returned",       ORANGE, "left"),
    (2, 1, 4.6,  "JSON-RPC: response with result",    RED,    "left"),
    (1, 0, 5.15, "AI processes result + responds",    BLUE,   "left"),
]
for fi, ti, fy, label, clr, direction in flows:
    fx = px[fi] + pw / 2
    tx = px[ti] + pw / 2
    lx = min(fx, tx)
    lw = abs(tx - fx)
    # Arrow shaft
    shaft = add_rect(s3, lx, fy + 0.08, lw, 0.06, clr, radius=False)
    # Arrowhead
    arrow_tip = add_rect(s3, (tx - 0.12) if direction == "right" else (tx + 0.01),
                         fy + 0.01, 0.15, 0.2, clr, radius=False)
    # Label
    mid_x = (fx + tx) / 2 - 1.2
    add_text(s3, mid_x, fy - 0.1, 2.4, 0.22,
             label, size=9, color=clr, align=PP_ALIGN.CENTER)

# Key points bottom
add_text(s3, 0.4, 5.75, 12.5, 0.28,
         "Key Protocol Details:",
         size=13, color=WHITE, bold=True)
kp = [
    ("Transport", "stdio / HTTP+SSE", BLUE),
    ("Format", "JSON-RPC 2.0", RED),
    ("Discovery", "Auto-list tools", LIME),
    ("Streaming", "Real-time results", ORANGE),
]
for i, (k, v, clr) in enumerate(kp):
    x = 0.4 + i * 3.2
    labeled_box(s3, x, 6.1, 3.0, 0.75, k, v,
                fill=DARK, title_clr=clr, sub_clr=WHITE,
                title_sz=12, sub_sz=12)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 4 — MCP ARCHITECTURE
# ════════════════════════════════════════════════════════════════════════════
s4 = prs.slides.add_slide(blank)
bg(s4, NAVY)
top_bar(s4, "MCP ARCHITECTURE", "Three-layer design: Host → Client → Server → Tools")
logo_placeholder(s4)

# Three swimlanes
lane_colors = [
    (0.3,  4.3, DARK,  "HOST LAYER",   BLUE),
    (4.8,  4.3, DARK,  "MCP LAYER",    RED),
    (9.35, 3.7, DARK,  "TOOL LAYER",   LIME),
]
for lx, lw, lc, lt, tc in lane_colors:
    sh = add_rect(s4, lx, 1.25, lw, 5.5, RGBColor(0x10,0x1A,0x35), DGRAY)
    add_text(s4, lx + 0.1, 1.3, lw - 0.2, 0.4,
             lt, size=11, color=tc, bold=True, align=PP_ALIGN.CENTER)

# Host layer boxes
labeled_box(s4, 0.55, 1.85, 1.7, 0.85, "VS Code", "Copilot Chat\nAgent Mode",
            fill=DARK, title_clr=BLUE, sub_clr=LGRAY, title_sz=12, sub_sz=10)
labeled_box(s4, 2.45, 1.85, 1.7, 0.85, "Claude\nDesktop", "Chat UI\nAI frontend",
            fill=DARK, title_clr=BLUE, sub_clr=LGRAY, title_sz=12, sub_sz=10)
labeled_box(s4, 0.55, 2.95, 3.6, 0.7, "MCP CLIENT (built into host)",
            "Manages connections · Sends requests · Receives results",
            fill=RGBColor(0x12,0x22,0x48), title_clr=WHITE, sub_clr=LGRAY,
            title_sz=12, sub_sz=9, border_clr=BLUE)

# MCP layer
labeled_box(s4, 5.0, 1.85, 3.8, 0.75, "MCP SERVER",
            "Python / Node / Any language",
            fill=RED, title_clr=WHITE, sub_clr=RGBColor(0xFF,0xDD,0xDD),
            title_sz=14, sub_sz=10, border_clr=RED)
mcp_boxes = [
    ("Tool Registry", "Lists available tools"),
    ("Request Router", "Routes to right handler"),
    ("Tool Handlers", "Executes the logic"),
    ("Resource Manager", "Serves context data"),
]
for i, (t, d) in enumerate(mcp_boxes):
    r = i // 2; c = i % 2
    labeled_box(s4, 5.0 + c * 2.0, 2.8 + r * 1.1, 1.85, 0.9,
                t, d, fill=DARK, title_clr=YELLOW, sub_clr=LGRAY,
                title_sz=10, sub_sz=9)

# Tool layer
tools_list = [
    ("Browser", "Playwright\nDom analysis", LIME),
    ("Excel", "openpyxl\nTest data", ORANGE),
    ("File System", "Code gen\nTest files", BLUE),
    ("HTTP API", "REST calls\nAssertions", RED),
]
for i, (t, d, clr) in enumerate(tools_list):
    labeled_box(s4, 9.4, 1.85 + i * 1.25, 3.5, 1.05,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=13, sub_sz=10)

# Arrows between layers
arrow_right(s4, 4.05, 2.3, 0.75, 0.25, RED)
arrow_right(s4, 4.05, 3.5, 0.75, 0.25, RED)
arrow_right(s4, 9.0, 2.3, 0.25, 0.25, LIME)
arrow_right(s4, 9.0, 3.5, 0.25, 0.25, LIME)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 5 — MCP COMMUNICATION (JSON-RPC Detail)
# ════════════════════════════════════════════════════════════════════════════
s5 = prs.slides.add_slide(blank)
bg(s5, NAVY)
top_bar(s5, "MCP COMMUNICATION", "JSON-RPC 2.0 over stdio — how messages actually flow")
logo_placeholder(s5)

# Left: Initialization flow
add_text(s5, 0.4, 1.3, 5.5, 0.35, "1. INITIALIZATION", size=14, color=RED, bold=True)
init_steps = [
    ("Client sends initialize", BLUE),
    ("Server responds: capabilities", RED),
    ("Client sends initialized", BLUE),
    ("Handshake complete", LIME),
]
for i, (txt_s, clr) in enumerate(init_steps):
    labeled_box(s5, 0.4, 1.75 + i * 0.85, 5.5, 0.7,
                txt_s, fill=DARK, title_clr=clr, title_sz=13)
    if i < len(init_steps) - 1:
        arrow_down(s5, 2.95, 2.43 + i * 0.85, 0.32, clr)

# Right: Tool call flow
add_text(s5, 7.2, 1.3, 5.7, 0.35, "2. TOOL CALL FLOW", size=14, color=LIME, bold=True)
tool_steps = [
    ("Client: tools/list request", BLUE,   '{"method":"tools/list"}'),
    ("Server: returns tool schemas", RED,   '{"tools":[{"name":"..."}]}'),
    ("Client: tools/call + args", BLUE,    '{"method":"tools/call","params":{...}}'),
    ("Server: executes + returns", ORANGE, '{"result":{"content":[...]}}'),
]
for i, (label, clr, msg) in enumerate(tool_steps):
    labeled_box(s5, 7.2, 1.75 + i * 1.2, 5.7, 1.0,
                label, msg, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=12, sub_sz=10)
    if i < len(tool_steps) - 1:
        arrow_down(s5, 9.85, 2.73 + i * 1.2, 0.32, clr)

# Bottom: transport options
add_text(s5, 0.4, 5.75, 12.5, 0.3, "Transport Options:", size=13, color=WHITE, bold=True)
transports = [
    ("stdio", "Process I/O\nDefault for local servers", BLUE),
    ("HTTP + SSE", "Remote servers\nStreaming support", ORANGE),
    ("WebSocket", "Bidirectional\nReal-time updates", LIME),
]
for i, (t, d, clr) in enumerate(transports):
    labeled_box(s5, 0.4 + i * 4.2, 6.1, 3.9, 1.1,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=14, sub_sz=11)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 6 — BUILDING AN MCP SERVER (Small Project Flowchart)
# ════════════════════════════════════════════════════════════════════════════
s6 = prs.slides.add_slide(blank)
bg(s6, NAVY)
top_bar(s6, "BUILDING AN MCP SERVER", "5 steps to wire AI to your tools")
logo_placeholder(s6)

# Horizontal 5-step flowchart
steps = [
    ("1\nDefine\nTools",         "List what the\nAI can do",          RED),
    ("2\nAdd\nHandlers",         "Write the Python\nfunction logic",   BLUE),
    ("3\nRegister\nwith Server", "Attach handlers\nto MCP app",       ORANGE),
    ("4\nConfigure\nTransport",  "stdio or HTTP\nconnection",         YELLOW),
    ("5\nConnect\nto Host",      "VS Code / Claude\nDesktop config",  LIME),
]
bw = 2.1
bh = 2.0
gap = 0.35
start_x = 0.35

for i, (title, desc, clr) in enumerate(steps):
    x = start_x + i * (bw + gap)
    # Step box
    sh = add_rect(s6, x, 1.4, bw, bh, DARK, clr)
    tf = sh.text_frame
    tf.margin_top = Inches(0.1)
    p = tf.paragraphs[0]
    p.text = title
    p.font.size  = Pt(20)
    p.font.bold  = True
    p.font.color.rgb = clr
    p.font.name  = "Calibri"
    p.alignment  = PP_ALIGN.CENTER
    p2 = tf.add_paragraph()
    p2.text = desc
    p2.font.size  = Pt(11)
    p2.font.color.rgb = LGRAY
    p2.font.name  = "Calibri"
    p2.alignment  = PP_ALIGN.CENTER
    # Arrow
    if i < len(steps) - 1:
        arrow_right(s6, x + bw, 2.25, gap, 0.28, clr)

# Code snippets below each step
snippets = [
    'Tool(\n  name="analyze_page",\n  inputSchema={...}\n)',
    'async def analyze(\n  url: str\n):\n  # your logic\n  return result',
    '@app.call_tool()\nasync def call(name,args):\n  if name=="analyze":\n    ...',
    'async with\nstdio_server() as s:\n  await app.run(\n    s[0],s[1],opts)',
    '# .vscode/mcp.json\n{"mcpServers":{\n  "my-server":{\n    "command":"python"\n}}}',
]
for i, snippet in enumerate(snippets):
    x = start_x + i * (bw + gap)
    sh = add_rect(s6, x, 3.55, bw, 2.6, RGBColor(0x0D,0x14,0x1F), DGRAY)
    tf = sh.text_frame
    tf.margin_left = Inches(0.12)
    tf.margin_top  = Inches(0.1)
    p = tf.paragraphs[0]
    p.text = snippet
    p.font.size  = Pt(8.5)
    p.font.color.rgb = RGBColor(0xA0, 0xD0, 0xFF)
    p.font.name  = "Cascadia Code"


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 7 — REAL-WORLD EXAMPLE (MCP connects Claude to Playwright)
# ════════════════════════════════════════════════════════════════════════════
s7 = prs.slides.add_slide(blank)
bg(s7, NAVY)
top_bar(s7, "MCP IN ACTION", "Claude + MCP Server + Playwright — end-to-end in 30 seconds")
logo_placeholder(s7)

# Prompt box at top
prompt_sh = add_rect(s7, 0.4, 1.35, 12.5, 0.65, RGBColor(0x12,0x22,0x48), BLUE)
tf = prompt_sh.text_frame
tf.margin_left = Inches(0.2)
tf.margin_top  = Inches(0.12)
p = tf.paragraphs[0]
p.text = 'You say to Claude:  "Read my Excel test cases, open the login page, find all interactive elements, and generate a pytest test file"'
p.font.size = Pt(13)
p.font.color.rgb = YELLOW
p.font.bold = True
p.font.name = "Calibri"

# 6 chain steps flowing left-to-right then wrap
chain = [
    ("read_test_cases",      "Reads TC001\nfrom Excel",                RED),
    ("analyze_page\n/login", "Opens Chromium\nSnapshots DOM",          BLUE),
    ("find_locators",        "#username\n#password\nbutton[submit]",   LIME),
    ("update_locator\n_cache","Saves to Excel\nLocatorCache sheet",    ORANGE),
    ("generate_test\n_file",  "Writes pytest\n.py file",               YELLOW),
    ("run_tests",             "Executes tests\nAll pass!",             LIME),
]
cx = [0.35, 2.55, 4.75, 6.95, 9.15, 11.35]
cw, ch = 1.95, 1.55
cy = 2.2
for i, (title, desc, clr) in enumerate(chain):
    sh = add_rect(s7, cx[i], cy, cw, ch, DARK, clr)
    tf = sh.text_frame
    tf.margin_top = Inches(0.08)
    p = tf.paragraphs[0]
    p.text = title
    p.font.size  = Pt(11)
    p.font.bold  = True
    p.font.color.rgb = clr
    p.font.name  = "Calibri"
    p.alignment  = PP_ALIGN.CENTER
    p2 = tf.add_paragraph()
    p2.text = desc
    p2.font.size  = Pt(10)
    p2.font.color.rgb = LGRAY
    p2.font.name  = "Calibri"
    p2.alignment  = PP_ALIGN.CENTER
    if i < len(chain) - 1:
        arrow_right(s7, cx[i] + cw, cy + 0.62, 0.45, 0.28, clr)

# Result box
add_rect(s7, 0.4, 4.1, 12.5, 0.65, RED, radius=False)
add_text(s7, 0.55, 4.2, 12.2, 0.45,
         "RESULT:  test_tc001_login_test.py generated, locator cache updated, test PASSED — Total time: ~30 seconds",
         size=14, color=WHITE, bold=True, align=PP_ALIGN.CENTER)

# Data flow labels below
labels = [
    (0.35, "Excel input"),
    (2.55, "Live browser"),
    (4.75, "CSS selectors"),
    (6.95, "Excel output"),
    (9.15, "Python file"),
    (11.35, "Test report"),
]
for lx, lb in labels:
    add_text(s7, lx, 4.95, cw, 0.35, lb,
             size=10, color=DGRAY, align=PP_ALIGN.CENTER, italic=True)

# Benefits row
benefits = [
    ("Zero manual\nlocator writing", BLUE),
    ("30 sec vs 30 min", RED),
    ("Self-healing\nlocators", LIME),
    ("Non-QA can\nadd tests", ORANGE),
]
for i, (b, clr) in enumerate(benefits):
    labeled_box(s7, 0.4 + i * 3.2, 5.5, 3.0, 1.1,
                b, fill=DARK, title_clr=clr, title_sz=13)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 8 — WHAT I'M BUILDING
# ════════════════════════════════════════════════════════════════════════════
s8 = prs.slides.add_slide(blank)
bg(s8, NAVY)
top_bar(s8, "WHAT I'M BUILDING", "MCP Automation Framework — AI-driven test generation for AMEX Project")
logo_placeholder(s8)

# Central architecture diagram
# User writes Excel  →  MCP Server (20+ tools)  →  Browser + Files  →  Test Suite

# Row 1: Input
add_text(s8, 0.35, 1.3, 12.5, 0.3, "INPUT", size=11, color=DGRAY, bold=True)
inputs = [
    ("Excel\nTest Cases",  "Action + Value\n+ Expected only\n(no locators needed)", RED),
    (".env\nConfig",        "BASE_URL\nCredentials\nBrowser settings",              BLUE),
]
for i, (t, d, clr) in enumerate(inputs):
    labeled_box(s8, 0.35 + i * 3.2, 1.65, 2.8, 1.5,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=14, sub_sz=10)

# Arrow to MCP
add_text(s8, 6.3, 2.1, 1.5, 0.35, "feeds into", size=10, color=DGRAY, align=PP_ALIGN.CENTER, italic=True)
arrow_right(s8, 6.4, 2.25, 0.85, 0.28, RED)

# MCP Server (center, large)
sh_mcp = add_rect(s8, 7.5, 1.45, 3.5, 1.85, RED)
tf = sh_mcp.text_frame
tf.margin_top = Inches(0.12)
p = tf.paragraphs[0]
p.text = "MCP SERVER"
p.font.size = Pt(22)
p.font.bold = True
p.font.color.rgb = WHITE
p.font.name = "Calibri"
p.alignment = PP_ALIGN.CENTER
for line in ["20+ Tools", "smart_generate.py", "DOM Analyzer · Self-Healer"]:
    p2 = tf.add_paragraph()
    p2.text = line
    p2.font.size = Pt(10)
    p2.font.color.rgb = RGBColor(0xFF,0xDD,0xDD)
    p2.font.name = "Calibri"
    p2.alignment = PP_ALIGN.CENTER

# Arrow right
arrow_right(s8, 11.15, 2.2, 0.5, 0.28, LIME)

# Outputs column
out_items = [
    ("Locator\nCache",   "Auto-discovered\nCSS selectors", LIME),
    ("Test Files\n.py",  "Ready-to-run\npytest files",     ORANGE),
]
for i, (t, d, clr) in enumerate(out_items):
    labeled_box(s8, 11.8, 1.5 + i * 0.98, 1.35, 0.85,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=10, sub_sz=8)

# Row 2: Browser live analysis
add_text(s8, 0.35, 3.55, 12.5, 0.3, "BROWSER (Playwright  ·  HEADLESS=false to watch live)",
         size=11, color=DGRAY, bold=True)

browser_steps = [
    ("Navigate\nto URL", BLUE),
    ("Analyze\nDOM", BLUE),
    ("Match\nAction→Element", RED),
    ("Discover\nLocator", LIME),
    ("Write back\nto Excel", ORANGE),
]
bsx = [0.35, 2.9, 5.45, 8.0, 10.55]
bsw = 2.25
for i, (t, clr) in enumerate(browser_steps):
    labeled_box(s8, bsx[i], 3.9, bsw, 0.85,
                t, fill=DARK, title_clr=clr, title_sz=12)
    if i < len(browser_steps) - 1:
        arrow_right(s8, bsx[i] + bsw, 4.2, 0.42, 0.25, clr)

# Row 3: Output
add_text(s8, 0.35, 5.0, 12.5, 0.3, "OUTPUT", size=11, color=DGRAY, bold=True)
outputs = [
    ("Generated\nTest Files",   "tests/generated/\ntest_tc001_*.py",    LIME),
    ("HTML Report",              "reports/html/\nindex.html",            BLUE),
    ("Locator Cache\nUpdated",   "Excel LocatorCache\nsheet refreshed",  ORANGE),
    ("Self-Healing",             "Auto-fix broken\nlocators on failure", RED),
]
for i, (t, d, clr) in enumerate(outputs):
    labeled_box(s8, 0.35 + i * 3.2, 5.35, 2.9, 1.3,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=12, sub_sz=10)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 9 — HELLO WORLD: VS CODE EXTENSION
# ════════════════════════════════════════════════════════════════════════════
s9 = prs.slides.add_slide(blank)
bg(s9, NAVY)
top_bar(s9, "HELLO WORLD: VS CODE EXTENSION",
        "Build and run your first extension in 5 steps")
logo_placeholder(s9)

# Horizontal 5-step flowchart (same pattern as slide 6)
steps9 = [
    ("1\nInstall\nTools",    "node -v\nnpm install -g\nyo generator-code",         RED),
    ("2\nScaffold\nProject", "yo code\n→ TypeScript\n→ name: hello-world",         BLUE),
    ("3\nOpen in\nVS Code",  "code hello-world\nSee extension.ts\n+ package.json", ORANGE),
    ("4\nPress\nF5",         "Extension Dev\nHost opens\nnew VS Code window",      YELLOW),
    ("5\nRun\nCommand",      "Ctrl+Shift+P\n→ Hello World\n→ notification!",       LIME),
]
bw9, bh9, gap9, start9 = 2.1, 2.1, 0.35, 0.35
for i, (title, desc, clr) in enumerate(steps9):
    x = start9 + i * (bw9 + gap9)
    sh = add_rect(s9, x, 1.4, bw9, bh9, DARK, clr)
    tf = sh.text_frame
    tf.margin_top = Inches(0.1)
    p = tf.paragraphs[0]
    p.text = title
    p.font.size = Pt(20); p.font.bold = True
    p.font.color.rgb = clr; p.font.name = "Calibri"
    p.alignment = PP_ALIGN.CENTER
    p2 = tf.add_paragraph()
    p2.text = desc
    p2.font.size = Pt(11); p2.font.color.rgb = LGRAY
    p2.font.name = "Calibri"; p2.alignment = PP_ALIGN.CENTER
    if i < len(steps9) - 1:
        arrow_right(s9, x + bw9, 2.35, gap9, 0.28, clr)

# Code snippet
code9 = (
    "// src/extension.ts (auto-generated)\n"
    "export function activate(context: vscode.ExtensionContext) {\n"
    "  const cmd = vscode.commands.registerCommand(\n"
    "    'hello-world.helloWorld',\n"
    "    () => vscode.window.showInformationMessage('Hello World!')\n"
    "  );\n"
    "  context.subscriptions.push(cmd);\n"
    "}"
)
sh_c = add_rect(s9, 0.35, 3.7, 8.2, 2.55, RGBColor(0x0D, 0x14, 0x1F), DGRAY)
tf = sh_c.text_frame
tf.margin_left = Inches(0.15); tf.margin_top = Inches(0.12)
p = tf.paragraphs[0]
p.text = code9; p.font.size = Pt(9)
p.font.color.rgb = RGBColor(0xA0, 0xD0, 0xFF)
p.font.name = "Cascadia Code"

# Key facts (right of code)
facts9 = [
    ("package.json", "Commands &\nactivation events", BLUE),
    ("extension.ts",  "activate() is\nthe entry point",  RED),
    ("Ctrl+R",        "Reload Dev Host\nafter changes",   LIME),
]
for i, (t, d, clr) in enumerate(facts9):
    labeled_box(s9, 8.75, 3.7 + i * 0.87, 4.2, 0.8,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=12, sub_sz=10)


# ════════════════════════════════════════════════════════════════════════════
# SLIDE 10 — LOCATORLENS
# ════════════════════════════════════════════════════════════════════════════
s10 = prs.slides.add_slide(blank)
bg(s10, NAVY)
top_bar(s10, "LOCATORLENS",
        "AI-Powered Web Element Locator Capture — VS Code Extension for QA")
logo_placeholder(s10)

# What it does — left panel
add_text(s10, 0.35, 1.3, 6.1, 0.3, "WHAT IT DOES", size=11, color=DGRAY, bold=True)
what_items = [
    ("CDP Capture",      "Click any element in Chrome —\nlocators captured instantly via CDP", BLUE),
    ("AI Scoring",       "Claude API scores stability:\ngetByTestId > getByRole > CSS",        RED),
    ("POM Generator",    "Auto-generates typed Playwright\nPage Object Model classes",         LIME),
    ("Workspace Audit",  "Scans test files, flags fragile\nlocators as VS Code diagnostics",   ORANGE),
]
for i, (t, d, clr) in enumerate(what_items):
    labeled_box(s10, 0.35, 1.65 + i * 1.25, 6.0, 1.1,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=14, sub_sz=11)

# Vertical divider
add_rect(s10, 6.6, 1.3, 0.03, 5.4, DGRAY, radius=False)

# Stability scoring panel — right
add_text(s10, 6.85, 1.3, 6.1, 0.3, "STABILITY SCORING", size=11, color=DGRAY, bold=True)
score_items = [
    ("70 – 100  STABLE",   "+15 data-testid  |  +10 getByRole/Label",    LIME),
    ("40 – 69   FRAGILE",  "Deep nesting  |  class-only selectors",       YELLOW),
    ("0  – 39   CRITICAL", "Numeric IDs  |  :nth-child  |  bare tags",    RED),
]
for i, (t, d, clr) in enumerate(score_items):
    labeled_box(s10, 6.85, 1.65 + i * 1.0, 6.1, 0.85,
                t, d, fill=DARK, title_clr=clr, sub_clr=LGRAY,
                title_sz=13, sub_sz=11)

# Priority order
add_text(s10, 6.85, 4.75, 6.1, 0.3,
         "LOCATOR PRIORITY ORDER", size=11, color=DGRAY, bold=True)
priority = "getByTestId  >  getByLabel  >  getByPlaceholder  >  getByRole  >  getByText  >  CSS"
sh_pri = add_rect(s10, 6.85, 5.1, 6.1, 0.55, DARK, BLUE)
tf = sh_pri.text_frame
tf.margin_top = Inches(0.08); tf.margin_left = Inches(0.12)
p = tf.paragraphs[0]
p.text = priority; p.font.size = Pt(10)
p.font.color.rgb = BLUE; p.font.name = "Calibri"

# Bottom: architecture summary
add_rect(s10, 0.35, 5.8, 12.5, 0.75, RGBColor(0x12, 0x22, 0x48), RED)
add_text(s10, 0.55, 5.9, 12.2, 0.55,
         "extension.ts  →  cdpBridge.ts (Chrome port 9222)  →  aiService.ts (Claude API)"
         "  →  pomGenerator.ts  →  locators.json",
         size=12, color=WHITE, bold=False, align=PP_ALIGN.CENTER)


# ── Save ─────────────────────────────────────────────────────────────────────
out = "MCP_Presentation_RohanKumar.pptx"
prs.save(out)
print(f"Saved: {out}  ({len(prs.slides)} slides)")
