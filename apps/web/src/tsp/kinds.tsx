import { cn } from "@doriface/ui";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { valueOf } from "./controls.ts";
import type { TspNode, TspProps } from "./document.ts";
import { useSurface, type SurfaceAccess } from "./interaction.tsx";
import { Glyph, Icon } from "./icons.tsx";
import { Message, Questions } from "./kinds-chat.tsx";
import { Buttons, Select, Slider, Switch } from "./kinds-controls.tsx";
import { AnsiText, DATA_RENDERERS } from "./kinds-data.tsx";
import { Field, Input, keyChordLabel } from "./kinds-input.tsx";
import { Empty, Scroll, Split } from "./kinds-layout.tsx";
import { Item, List, Tabs } from "./kinds-lists.tsx";
import { Elapsed, Meter, Shimmer, Skeleton } from "./kinds-motion.tsx";
import { Breadcrumb, Menu, Nav, Pager } from "./kinds-nav.tsx";
import { Table } from "./kinds-table.tsx";
import { Checklist, Rows, Stacktrace, Suggestions } from "./kinds-work.tsx";
import type { TspBlob } from "./session.ts";
import { Spans, TONES } from "./spans.tsx";
import { num, object, str, strings } from "./props.ts";

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);
const CODE_FENCE = /^```.*$/m;
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

const tone = (p: TspProps): string | undefined => TONES[str(p["tone"]) ?? ""];

function Children({ nodes }: { readonly nodes: readonly TspNode[] }): ReactNode {
  return nodes.map((node) => <NodeView key={node.id} node={node} />);
}

type Renderer = (props: { readonly node: TspNode }) => ReactNode;

function Chevron(): ReactNode {
  return (
    <span aria-hidden className="inline-block text-muted-foreground transition-transform group-open:rotate-90">
      ›
    </span>
  );
}

function Spinner(): ReactNode {
  return (
    <span
      aria-hidden
      className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}

function useFold(node: TspNode, open: boolean): (event: SyntheticEvent<HTMLDetailsElement>) => void {
  const surface = useSurface();
  return (event) => {
    const now = event.currentTarget.open;
    if (now !== open) surface?.send({ ev: "toggle", id: node.id, collapsed: !now });
  };
}

function Prompt({ node: { c } }: { readonly node: TspNode }): ReactNode {
  return (
    <div className="flex justify-end">
      <div className="flex min-w-0 max-w-[540px] flex-col gap-1 rounded-[18px_18px_6px_18px] bg-muted px-4 py-2.5">
        <Children nodes={c} />
      </div>
    </div>
  );
}

function Thought({ node }: { readonly node: TspNode }): ReactNode {
  const open = node.p["collapsed"] === false;
  return (
    <details
      open={open}
      onToggle={useFold(node, open)}
      className="group min-w-0 text-[13px] italic text-muted-foreground"
    >
      <summary className="flex cursor-default select-none items-center gap-1 py-0.5 hover:text-foreground">
        <Chevron />
        {node.p["live"] === true ? "Thinking…" : "Thought"}
      </summary>
      <div className="mt-1 pl-5">
        <Children nodes={node.c} />
      </div>
    </details>
  );
}

function Col({ node }: { readonly node: TspNode }): ReactNode {
  const part = str(node.p["chatPart"]);
  if (part === "prompt") return <Prompt node={node} />;
  if (part === "thought") return <Thought node={node} />;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Children nodes={node.c} />
    </div>
  );
}

function Row({ node: { c } }: { readonly node: TspNode }): ReactNode {
  return (
    <div className="flex min-w-0 flex-row items-center gap-2">
      <Children nodes={c} />
    </div>
  );
}

function Text({ node: { p } }: { readonly node: TspNode }): ReactNode {
  return <span className={cn("min-w-0 whitespace-pre-wrap break-words", tone(p))}>{str(p["text"])}</span>;
}

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.92em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return part;
  });
}

function Prose({ text }: { readonly text: string }): ReactNode {
  return text
    .trim()
    .split(/(^#{1,6}[ \t].*$)|\n{2,}/m)
    .flatMap((part) => (part ? [part.replace(/^\n+|\n+$/g, "")] : []))
    .filter((part) => part !== "")
    .map((block, index) => {
      const marker = /^#{1,6}(?=[ \t])/.exec(block)?.[0];
      const Heading = marker === undefined ? undefined : HEADINGS[marker.length - 1];
      const lines = block.split("\n");
      if (Heading !== undefined) {
        return (
          <Heading key={index} className="font-semibold">
            {inline(block.replace(/^#{1,6}[ \t]+/, ""))}
          </Heading>
        );
      }
      if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
        return (
          <ul key={index} className="list-disc space-y-1 pl-5">
            {lines.map((line, at) => (
              <li key={at}>{inline(line.replace(/^\s*[-*]\s+/, ""))}</li>
            ))}
          </ul>
        );
      }
      if (lines.every((line) => /^\s*\d+\.\s+/.test(line))) {
        return (
          <ol key={index} className="list-decimal space-y-1 pl-5">
            {lines.map((line, at) => (
              <li key={at}>{inline(line.replace(/^\s*\d+\.\s+/, ""))}</li>
            ))}
          </ol>
        );
      }
      return (
        <p key={index} className="whitespace-pre-wrap break-words">
          {inline(block)}
        </p>
      );
    });
}

function Markdown({ node: { p } }: { readonly node: TspNode }): ReactNode {
  const parts = (str(p["text"]) ?? "").split(CODE_FENCE);
  return (
    <div className="flex min-w-0 flex-col gap-3 leading-relaxed">
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <pre
            key={index}
            className="overflow-x-auto rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-[12.5px] text-term-fg"
          >
            {part.replace(/^\n|\n$/g, "")}
          </pre>
        ) : (
          <Prose key={index} text={part} />
        ),
      )}
    </div>
  );
}

function Doc({ node }: { readonly node: TspNode }): ReactNode {
  const ref = useRef<HTMLElement>(null);
  const jump = object(node.p["jump"]);
  const heading = num(jump?.["heading"]);
  const n = num(jump?.["n"]);
  const lastJump = useRef<number | undefined>(n);
  useEffect(() => {
    if (n === lastJump.current) return;
    lastJump.current = n;
    if (n === undefined || heading === undefined) return;
    const headings = ref.current?.querySelectorAll("h1,h2,h3,h4,h5,h6");
    headings?.[heading]?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [heading, n]);
  return (
    <section
      ref={ref}
      aria-label={str(node.p["label"]) ?? "Document"}
      className="sf-doc min-h-0 min-w-0 overflow-y-auto"
    >
      <Markdown node={node} />
    </section>
  );
}

function Boxed({ label, children }: { readonly label: string | undefined; readonly children: ReactNode }): ReactNode {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted/50">
      {label === undefined ? null : (
        <div className="px-3 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      )}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[12.5px] text-term-fg">
        {children}
      </pre>
    </div>
  );
}

function Code({ node: { p } }: { readonly node: TspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  return text === "" ? null : <Boxed label={str(p["label"])}>{text}</Boxed>;
}

function Ansi({ node: { p } }: { readonly node: TspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  return text === "" ? null : (
    <Boxed label={str(p["label"])}>
      <AnsiText text={text} />
    </Boxed>
  );
}

function Editor({ node: { p } }: { readonly node: TspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  const at = Math.min(Math.max(num(p["cursor"]) ?? text.length, 0), text.length);
  const under = text.slice(at, at + 1);
  return (
    <div
      className="min-h-6 whitespace-pre-wrap break-words rounded-2xl border border-border bg-card px-4 py-3 font-mono"
      role="textbox"
      aria-multiline="true"
    >
      {text === "" && str(p["placeholder"]) !== undefined ? (
        <span className="text-muted-foreground">{str(p["placeholder"])}</span>
      ) : (
        text.slice(0, at)
      )}
      <span className="bg-term-cursor text-term-bg">{under === "" || under === "\n" ? " " : under}</span>
      {under === "\n" ? "\n" : ""}
      {text.slice(at + 1)}
    </div>
  );
}

function StepGlyph({ status }: { readonly status: string | undefined }): ReactNode {
  if (status === "pending" || status === "running") return <Spinner />;
  return status === "error" ? <span className="text-destructive">✕</span> : <span className="text-affirmative">✓</span>;
}

function Tool({ node }: { readonly node: TspNode }): ReactNode {
  const { p, c } = node;
  const open = p["collapsed"] !== true;
  return (
    <details open={open} onToggle={useFold(node, open)} className="group min-w-0 text-[13px]">
      <summary className="flex cursor-default select-none items-center gap-2 py-0.5">
        <span className="inline-flex w-3.5 justify-center">
          <StepGlyph status={str(p["status"])} />
        </span>
        <span className="font-medium">{str(p["title"]) ?? str(p["name"])}</span>
        <span className="min-w-0 truncate text-muted-foreground">{str(p["target"])}</span>
        <span className="ml-auto">
          <Chevron />
        </span>
      </summary>
      <div className="mt-1 flex flex-col gap-2 pl-6">
        <Children nodes={c} />
      </div>
    </details>
  );
}

const nonEmpty = (value: unknown): string | undefined => {
  const text = str(value);
  return text === undefined || text === "" ? undefined : text;
};

const isDisabled = (p: TspProps): boolean => p["disabled"] === true || nonEmpty(p["disabled"]) !== undefined;

function buttonKeyLabels(keys: unknown): readonly string[] {
  return strings(keys).map((key) => keyChordLabel([key]) ?? key);
}

/** A button's tooltip: the disabled reason, else `title`, else its label and keycaps (`Save  R`). */
export function buttonTooltip(p: TspProps): string | undefined {
  const reason = nonEmpty(p["disabled"]);
  if (reason !== undefined) return reason;
  const title = str(p["title"]);
  if (title !== undefined) return title;
  const keys = buttonKeyLabels(p["keys"]);
  return keys.length === 0 ? undefined : `${str(p["text"]) ?? ""}  ${keys.join("+")}`;
}

function Button({ node }: { readonly node: TspNode }): ReactNode {
  const { p } = node;
  const surface = useSurface();
  const text = str(p["text"]) ?? "";
  const disabled = isDisabled(p);
  const busy = p["busy"] === true;
  const inert = disabled || busy;
  const on = p["on"] === true;
  const icon = nonEmpty(p["icon"]);
  const variant = p["variant"] === "primary" ? "primary" : "default";
  const title = buttonTooltip(p);
  const actions = object(p["actions"]);
  const clickAct = str(actions?.["click"]) ?? "click";
  const dblclickAct = str(actions?.["dblclick"]);
  const keyLabels = buttonKeyLabels(p["keys"]);
  const ariaLabel = text !== "" ? str(p["aria"]) : (str(p["aria"]) ?? title ?? clickAct);
  return (
    <button
      type="button"
      data-variant={variant}
      disabled={inert}
      aria-disabled={disabled || undefined}
      aria-busy={busy || undefined}
      aria-pressed={on || undefined}
      aria-label={ariaLabel}
      title={title}
      onClick={(event) => {
        if (inert || surface === null) return;
        sendAction(surface, node, clickAct, event);
      }}
      onDoubleClick={(event) => {
        if (inert || surface === null || dblclickAct === undefined) return;
        sendAction(surface, node, dblclickAct, event);
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium disabled:opacity-50",
        variant === "primary" ? "bg-primary text-primary-foreground" : "border border-border bg-card",
        on && (variant === "primary" ? "ring-2 ring-primary/40" : "bg-primary/15 text-primary ring-1 ring-primary/40"),
      )}
    >
      {busy ? <Spinner /> : icon === undefined ? null : <Glyph name={icon} />}
      {text}
      {keyLabels.length === 0 ? null : (
        <span
          aria-hidden="true"
          className="sf-kbd kbds inline-flex items-center gap-0.5 text-[11.5px] font-normal opacity-60"
        >
          {keyLabels.map((label, index) => (
            <kbd key={index} className="kbd">
              {label}
            </kbd>
          ))}
        </span>
      )}
    </button>
  );
}

function Control({ node }: { readonly node: TspNode }): ReactNode {
  const surface = useSurface();
  const type = node.p["type"];
  if (surface === null || (type !== "checkbox" && type !== "radio")) return null;
  return (
    <input
      type={type}
      name={str(node.p["name"])}
      value={valueOf(node)}
      checked={surface.checkedOf(node)}
      disabled={node.p["disabled"] === true}
      onChange={() => surface.flip(node)}
      className="size-4 accent-primary"
    />
  );
}

function El({ node }: { readonly node: TspNode }): ReactNode {
  const content = (
    <>
      {str(node.p["text"])}
      <Children nodes={node.c} />
    </>
  );
  switch (str(node.p["tag"])) {
    case "form":
      return (
        <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => event.preventDefault()}>
          {content}
        </form>
      );
    case "label":
      return <label className="flex min-w-0 items-center gap-2">{content}</label>;
    case "input":
      return <Control node={node} />;
    case "button":
      return (
        <button
          type="button"
          disabled={node.p["disabled"] === true}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-[13px] font-medium disabled:opacity-50"
        >
          {content}
        </button>
      );
    case "span":
      return <span className="min-w-0 break-words">{content}</span>;
    case "p":
      return <p className="min-w-0 whitespace-pre-wrap break-words">{content}</p>;
    default:
      return <div className="flex min-w-0 flex-col gap-1">{content}</div>;
  }
}

function useObjectUrl(blob: TspBlob | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (blob === undefined || !IMAGE_TYPES.has(blob.mime)) {
      setUrl(undefined);
      return undefined;
    }
    const made = URL.createObjectURL(new Blob([blob.bytes as Uint8Array<ArrayBuffer>], { type: blob.mime }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

function Zoomed({
  url,
  alt,
  onClose,
}: {
  readonly url: string;
  readonly alt: string;
  readonly onClose: () => void;
}): ReactNode {
  useEffect(() => {
    const close = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-6"
      onClick={onClose}
    >
      <img src={url} alt={alt} className="max-h-[92vh] max-w-[92vw] object-contain" />
    </div>
  );
}

function Image({ node: { p } }: { readonly node: TspNode }): ReactNode {
  const surface = useSurface();
  const id = str(p["blob"]);
  const blob = id === undefined ? undefined : surface?.blobs.get(id);
  const url = useObjectUrl(blob);
  const [zoomed, setZoomed] = useState(false);
  const alt = str(p["alt"]) ?? "";
  const ownClick = typeof p["actions"] === "object" && p["actions"] !== null && "click" in p["actions"];
  if (url === undefined) {
    const why = blob === undefined ? "The image data has not arrived" : "Not an image format this view can show";
    return (
      <div
        title={why}
        className="inline-flex max-w-full items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-[13px] text-muted-foreground"
      >
        {alt === "" ? (blob === undefined ? "Image loading" : "Image unavailable") : alt}
      </div>
    );
  }
  return (
    <>
      <img
        src={url}
        alt={alt}
        width={num(p["w"])}
        height={num(p["h"])}
        onClick={ownClick ? undefined : () => setZoomed(true)}
        className={cn(
          "max-h-96 max-w-full rounded-md object-contain ring-1 ring-border",
          !ownClick && "cursor-zoom-in",
        )}
      />
      {zoomed ? <Zoomed url={url} alt={alt} onClose={() => setZoomed(false)} /> : null}
    </>
  );
}

function Headed({ node, children }: { readonly node: TspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  return (
    <>
      {p["head"] === undefined && p["meta"] === undefined && p["status"] === undefined ? null : (
        <div className="flex items-baseline gap-2 text-sm">
          {p["status"] === undefined ? null : <StepGlyph status={str(p["status"])} />}
          <span className="font-semibold">
            <Spans value={p["head"]} />
          </span>
          <span className="text-muted-foreground">
            <Spans value={p["meta"]} />
          </span>
        </div>
      )}
      {children}
    </>
  );
}

function Card({ node }: { readonly node: TspNode }): ReactNode {
  const body = (
    <div className="flex flex-col gap-2">
      <Children nodes={node.c} />
    </div>
  );
  const open = node.p["collapsed"] !== true;
  const onToggle = useFold(node, open);
  const box = cn("min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-card-foreground", tone(node.p));
  if (node.p["collapsible"] !== true) {
    return (
      <section className={cn(box, "flex flex-col gap-2")}>
        <Headed node={node}>{body}</Headed>
      </section>
    );
  }
  return (
    <details open={open} onToggle={onToggle} className={cn(box, "group")}>
      <summary className="flex cursor-default select-none items-baseline gap-2">
        <Chevron />
        <Headed node={node}>{null}</Headed>
      </summary>
      <div className="mt-2">{body}</div>
    </details>
  );
}

function Section({ node }: { readonly node: TspNode }): ReactNode {
  const open = node.p["collapsed"] !== true;
  const onToggle = useFold(node, open);
  const body = (
    <div className="flex flex-col gap-1 pl-3">
      <Children nodes={node.c} />
    </div>
  );
  if (node.p["collapsible"] !== true) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-sm text-muted-foreground">
          <Spans value={node.p["head"]} />
        </div>
        {body}
      </div>
    );
  }
  return (
    <details open={open} onToggle={onToggle} className="group min-w-0">
      <summary className="flex cursor-default select-none items-center gap-1 text-sm text-muted-foreground">
        <Chevron />
        <Spans value={node.p["head"]} />
      </summary>
      {body}
    </details>
  );
}

function ListNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <List node={node}>
      <Children nodes={node.c} />
    </List>
  );
}

function ItemNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <Item node={node}>
      <Children nodes={node.c} />
    </Item>
  );
}

function SplitNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <Split
      node={node}
      panes={node.c.map((pane) => (
        <NodeView key={pane.id} node={pane} />
      ))}
    />
  );
}

function ScrollNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <Scroll node={node}>
      <Children nodes={node.c} />
    </Scroll>
  );
}

function EmptyNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <Empty node={node}>
      <Children nodes={node.c} />
    </Empty>
  );
}

function FieldNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <Field node={node}>
      <Children nodes={node.c} />
    </Field>
  );
}

function ButtonsNode({ node }: { readonly node: TspNode }): ReactNode {
  return (
    <Buttons node={node}>
      <Children nodes={node.c} />
    </Buttons>
  );
}

/** A kind this view does not draw: its children still show, so nothing a program sent inside it is lost. */
function Unknown({ node: { c } }: { readonly node: TspNode }): ReactNode {
  return <Children nodes={c} />;
}

const RENDERERS = {
  col: Col,
  row: Row,
  text: Text,
  md: Markdown,
  doc: Doc,
  code: Code,
  ansi: Ansi,
  rows: Rows,
  card: Card,
  section: Section,
  ...DATA_RENDERERS,
  table: Table,
  tabs: Tabs,
  list: ListNode,
  item: ItemNode,
  split: SplitNode,
  scroll: ScrollNode,
  empty: EmptyNode,
  shimmer: Shimmer,
  skeleton: Skeleton,
  elapsed: Elapsed,
  meter: Meter,
  icon: Icon,
  editor: Editor,
  input: Input,
  field: FieldNode,
  switch: Switch,
  slider: Slider,
  select: Select,
  buttons: ButtonsNode,
  menu: Menu,
  nav: Nav,
  breadcrumb: Breadcrumb,
  pager: Pager,
  checklist: Checklist,
  suggestions: Suggestions,
  stacktrace: Stacktrace,
  message: ({ node }) => <Message node={node} renderChild={(child) => <NodeView key={child.id} node={child} />} />,
  questions: ({ node }) => <Questions node={node} renderChild={(child) => <NodeView key={child.id} node={child} />} />,
  spinner: Spinner,
  tool: Tool,
  button: Button,
  el: El,
  image: Image,
} satisfies Record<string, Renderer>;

/** The kinds this view draws, which is what the hello reply tells a program it may send. */
export const SUPPORTED_KINDS: readonly string[] = Object.keys(RENDERERS);

function isSupported(kind: string): kind is keyof typeof RENDERERS {
  return Object.hasOwn(RENDERERS, kind);
}

const copyText = (node: TspNode): string => str(node.p["text"]) ?? node.c.map(copyText).join("\n");

function modifiers(event: MouseEvent): { mods?: string[] } {
  const held = [
    event.shiftKey && "shift",
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.metaKey && "meta",
  ].filter((name): name is string => typeof name === "string");
  return held.length === 0 ? {} : { mods: held };
}

/** A node with a click or double-click action: `copy` stays here, a fold is the node's own, the rest go to the program. */
function Acting({ node, children }: { readonly node: TspNode; readonly children: ReactNode }): ReactNode {
  const surface = useSurface();
  const actions = object(node.p["actions"]);
  const disabled = isDisabled(node.p);
  const run = (act: unknown, event: MouseEvent): void => {
    const name = str(act);
    if (name === undefined || surface === null) return;
    if (name === "copy") {
      sendAction(surface, node, name, event);
      return;
    }
    if (disabled) return;
    sendAction(surface, node, name, event);
  };
  return (
    <div
      className="contents [&>*]:cursor-pointer"
      onClick={(event) => run(actions?.["click"], event)}
      onDoubleClick={(event) => run(actions?.["dblclick"], event)}
    >
      {children}
    </div>
  );
}

function sendAction(surface: SurfaceAccess, node: TspNode, act: string, event: MouseEvent): void {
  if (act === "toggle") return;
  if (act === "copy") {
    void navigator.clipboard?.writeText(copyText(node));
    return;
  }
  const at = act.indexOf("=");
  surface.send({
    ev: "action",
    id: node.id,
    act: at < 0 ? act : act.slice(0, at),
    ...(at < 0 ? {} : { value: act.slice(at + 1) }),
    ...modifiers(event),
    ...surface.valuesAt(node.id),
  });
}

export const NodeView = memo(function NodeView({ node }: { readonly node: TspNode }): ReactElement {
  const Draw: Renderer = isSupported(node.k) ? RENDERERS[node.k] : Unknown;
  const actions = node.p["actions"];
  const acting =
    node.k !== "button" &&
    typeof actions === "object" &&
    actions !== null &&
    ("click" in actions || "dblclick" in actions);
  return acting ? (
    <Acting node={node}>
      <Draw node={node} />
    </Acting>
  ) : (
    <Draw node={node} />
  );
});

export { Children };
