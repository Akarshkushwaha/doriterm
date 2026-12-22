import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { formAround, formValues, radioGroup, valueOf, type CheckedOf } from "./controls.ts";
import type { DspNode } from "./document.ts";
import type { DspBlob } from "./session.ts";

interface Flip {
  readonly checked: boolean;
  readonly basedOn: boolean;
}

export interface SurfaceAccess {
  readonly blobs: ReadonlyMap<string, DspBlob>;
  readonly checkedOf: CheckedOf;
  readonly flip: (node: DspNode) => void;
  readonly send: (event: Record<string, unknown>) => void;
  readonly valuesAt: (id: string) => { readonly values?: Record<string, unknown> };
  /** The IME syllable the pane's own terminal is composing right now, or "" when none is (issue #4657). */
  readonly composing: string;
}

const SurfaceContext = createContext<SurfaceAccess | null>(null);

export const useSurface = (): SurfaceAccess | null => useContext(SurfaceContext);

/** A flip the user made stands only while the program's own `checked` is what it was then. */
const checkedWith =
  (flips: ReadonlyMap<string, Flip>): CheckedOf =>
  (node) => {
    const flip = flips.get(node.id);
    const sent = node.p["checked"] === true;
    return flip !== undefined && flip.basedOn === sent ? flip.checked : sent;
  };

/** What a surface's nodes may do back to its program: send events, and keep the checks the user flipped. */
export function SurfaceProvider({
  root,
  blobs,
  send,
  composing = "",
  children,
}: {
  readonly root: DspNode;
  readonly blobs: ReadonlyMap<string, DspBlob>;
  readonly send: (event: Record<string, unknown>) => void;
  readonly composing?: string;
  readonly children: ReactNode;
}): ReactNode {
  const [flips, setFlips] = useState<ReadonlyMap<string, Flip>>(new Map());
  const access = useMemo<SurfaceAccess>(() => {
    const valuesIn = (id: string, checked: CheckedOf): { values?: Record<string, unknown> } => {
      const form = formAround(root, id);
      return form === undefined ? {} : { values: formValues(form, checked) };
    };
    const checkedOf = checkedWith(flips);
    return {
      blobs,
      checkedOf,
      send,
      composing,
      valuesAt: (id) => valuesIn(id, checkedOf),
      flip: (node) => {
        const next = new Map(flips);
        const keep = (target: DspNode, checked: boolean): void => {
          next.set(target.id, { checked, basedOn: target.p["checked"] === true });
        };
        if (node.p["type"] === "radio") {
          const form = formAround(root, node.id);
          for (const sibling of form === undefined ? [] : radioGroup(form, node)) keep(sibling, false);
          keep(node, true);
        } else keep(node, !checkedOf(node));
        setFlips(next);
        const checked = checkedWith(next);
        const name = node.p["name"];
        send({
          ev: "change",
          id: node.id,
          ...(typeof name === "string" && name !== "" ? { name } : {}),
          value: valueOf(node),
          checked: checked(node),
          ...valuesIn(node.id, checked),
        });
      },
    };
  }, [flips, root, blobs, send, composing]);
  return <SurfaceContext.Provider value={access}>{children}</SurfaceContext.Provider>;
}
