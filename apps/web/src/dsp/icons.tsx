import { cn } from "@doriface/ui";
import { DynamicIcon, type IconName } from "lucide-react/dynamic";
import type { ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { PROVIDER_ICON_FILES } from "./provider-icon-files.ts";
import { TONES } from "./spans.tsx";

/** The glyph names DSP takes from Tern's icon set, drawn with Lucide, as `name` or `name=lucide-name`: the other names Tern ships have no drawing here. */
const GLYPHS =
  "activity align-center=text-align-center align-justify=text-align-justify align-left=text-align-start align-right=text-align-end arrow-diag=arrow-up-right arrow-down arrow-left arrow-right arrow-up back=chevron-left backspace=delete bell binary blend blur=sun-dim bold bolt=zap box braces brain branch=git-branch broadcast=radio bug calendar camera cart=shopping-cart chart=chart-column check cherry chev=chevron-down chev-r=chevron-right chev-up=chevron-up clipboard clock code columns=columns-3 commit=git-commit-horizontal compass contrast copy corner-down-left corner-down-right cpu crop crosshair cube=cuboid cursor=mouse-pointer-2 cylinder database diagram=workflow diamond diff doc=file-text dock-down=panel-bottom-close dock-left=panel-left-close dock-right=panel-right-close dock-up=panel-top-close download droplet ellipse eraser ethernet=ethernet-port expand=maximize-2 eye eye-off fast-forward fetch=refresh-cw file file-code file-image file-plus files fit=scan flame flow=git-fork folder folder-go=folder-input folder-minus folder-open folder-plus footprints forward frame-next=skip-forward frame-prev=skip-back full-screen=fullscreen funnel funnel-x gauge gear=settings globe grid=layout-grid grip=grip-horizontal hand hash heading-1 heading-2 heading-3 help=circle-question-mark hexagon highlighter history home=house image inbox info ink=pencil-line italic kanban=square-kanban key key-round keyboard laptop lasso layers lightbulb line=slash link list list-checks list-ordered list-tree lock log-in log-out map merge=git-merge message=message-square message-alert=message-square-warning message-off=message-square-off mic minus monitor moon more=ellipsis newspaper note=notepad-text octagon-alert open=arrow-up-right package page-menu=text-align-start palette pause pen pilcrow pin play plug plus polygon=pentagon power prompt=terminal pull=download push=upload puzzle ram=memory-stick rebase=spline record=circle-dot rect=square redo=redo-2 refresh=rotate-cw repeat revert=rotate-ccw rewind rocket run=activity save scale scan-qr=scan-qr-code scissors search send server share=share-2 shield shield-alert shrink=minimize-2 sidebar=panel-left sigma sketch=shapes slash slash-circle=ban sliders=sliders-horizontal smartphone sort-x=list-x sparkle split=columns-2 split-down=rows-2 stack=gallery-vertical-end star stash=archive stethoscope sticky-note strikethrough sun swap=arrow-right-left tab-stack=copy table tag terminal=square-terminal text-quote thermometer timer trash=trash-2 tree=folder-tree triangle type underline undo=undo-2 unfold=unfold-vertical unified=square-menu unlock=lock-open user users valign-bottom=arrow-down-to-line valign-middle=fold-vertical valign-top=arrow-up-to-line vector=pen-tool vibrate video volume=volume-2 volume-x wand warn=triangle-alert wifi wrap=text-wrap wrench x x-circle=circle-x zoom-in zoom-out";

/** Words that name an icon when no icon has that name. */
const ALIASES =
  "success=check done=check error=x failed=x warning=warn pending=clock running=activity aborted=stop cancelled=stop disabled=minus model=sparkle goal=pin loop=redo git=branch pr=merge tokens=hash compaction=wand context=layers cost=hash time=clock omp=app-omp hermes=app-hermes agents=user agent=user job=run cache=database input=download output=send host=laptop session=history worktree=tree bash=terminal shell=terminal edit=pen write=pen read=doc web=globe url=link todo=list task=layers thinking=sparkle settings=sliders appearance=ink interaction=keyboard memory=brain tools=wand tasks=list providers=server plugins=box git-branch=branch sparkles=sparkle action=terminal extension=puzzle stats=chart news=newspaper export=open restart=revert compress=shrink handoff=forward question=help pencil=pen folderMove=folder-go folderMinus=folder-minus hammer=app-hammer prewalk=footprints jobs=run signIn=log-in signOut=log-out package=box fast=bolt voice=mic rule=scale skill=lightbulb mcp=plug path=folder token_total=hash time_spent=clock";

const table = (text: string): ReadonlyMap<string, string> =>
  new Map(
    text.split(" ").map((entry) => (entry.includes("=") ? (entry.split("=") as [string, string]) : [entry, entry])),
  );

const LUCIDE = table(GLYPHS);
const ALIAS = table(ALIASES);

/** The Lucide icon a DSP icon name or alias draws, once anything up to the last `.` is dropped; undefined when it has none. */
export function lucideName(name: string): string | undefined {
  const bare = name.slice(name.lastIndexOf(".") + 1);
  return LUCIDE.get(bare) ?? LUCIDE.get(ALIAS.get(bare) ?? "");
}

const PROVIDER_PREFIX = "provider:";

/** The mark a `provider:<name>` icon names, or undefined when the name is not a provider mark this view bundles. */
export function providerIcon(name: string): { readonly url: string; readonly color: boolean } | undefined {
  if (!name.startsWith(PROVIDER_PREFIX)) return undefined;
  const stem = name.slice(PROVIDER_PREFIX.length);
  const url = Object.hasOwn(PROVIDER_ICON_FILES, stem) ? PROVIDER_ICON_FILES[stem] : undefined;
  return url === undefined ? undefined : { url, color: stem.endsWith("-color") };
}

/** Whether an icon name draws anything: a Lucide icon or a provider mark. */
export function hasGlyph(name: string): boolean {
  return providerIcon(name) !== undefined || lucideName(name) !== undefined;
}

/** An icon by DSP name or `provider:<name>`, or the empty slot an unknown name leaves. */
export function Glyph({
  name,
  size = 14,
  className,
}: {
  readonly name: string | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}): ReactNode {
  const mark = name === undefined ? undefined : providerIcon(name);
  if (mark !== undefined) {
    const maskImage = `url(${JSON.stringify(mark.url)})`;
    return mark.color ? (
      <img src={mark.url} alt="" width={size} height={size} className={cn("shrink-0", className)} />
    ) : (
      <span
        aria-hidden="true"
        className={cn("inline-block shrink-0 bg-current", className)}
        style={{
          width: size,
          height: size,
          maskImage,
          WebkitMaskImage: maskImage,
          maskSize: "contain",
          WebkitMaskSize: "contain",
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
        }}
      />
    );
  }
  const lucide = name === undefined ? undefined : lucideName(name);
  return lucide === undefined ? (
    <span aria-hidden="true" className="inline-block shrink-0" style={{ width: size, height: size }} />
  ) : (
    <DynamicIcon
      name={lucide as IconName}
      size={size}
      aria-hidden="true"
      className={cn("shrink-0", className)}
      fallback={() => (
        <span aria-hidden="true" className="inline-block shrink-0" style={{ width: size, height: size }} />
      )}
    />
  );
}

export function Icon({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const name = typeof p["name"] === "string" ? p["name"] : undefined;
  const tone = typeof p["tone"] === "string" ? TONES[p["tone"]] : undefined;
  const label = typeof p["aria"] === "string" ? p["aria"] : undefined;
  return (
    <span role={label === undefined ? undefined : "img"} aria-label={label} className={cn("inline-flex", tone)}>
      <Glyph name={name} />
    </span>
  );
}
