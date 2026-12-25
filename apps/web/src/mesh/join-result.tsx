import { Notice } from "@doriface/ui";
import { Fragment } from "react";
import { refusalParts } from "../desktop/mesh-join.ts";
import { Command } from "./mesh-rows.tsx";

const LEAVE_COMMAND_LABEL = "Copy the command that leaves the mesh";

/** Lines as the host wrote them, keeping each line break. */
function KeptLines({ text }: { readonly text: string }) {
  return (
    <>
      {text.split("\n").map((line, index) => (
        <Fragment key={index}>
          {index === 0 ? null : <br />}
          {line}
        </Fragment>
      ))}
    </>
  );
}

/**
 * A host refusal: the command at the end of its first line is shown on its own line with its copy button, and every
 * other refusal is shown whole, its line breaks kept.
 */
export function JoinRefusal({ text }: { readonly text: string }) {
  const parts = refusalParts(text);
  if (parts === undefined) return <KeptLines text={text} />;
  return (
    <>
      <span className="block">{parts.before}</span>
      <Command command={parts.command} label={LEAVE_COMMAND_LABEL} />
      {parts.after === "" ? null : (
        <span className="block">
          <KeptLines text={parts.after} />
        </span>
      )}
    </>
  );
}

/** This computer was in that mesh already: nothing changed, and the host's leave command sits below when it sent one. */
export function JoinAlready({ leave }: { readonly leave?: string | undefined }) {
  return (
    <Notice title="This computer is in this mesh already; nothing changed.">
      If it was disconnected from the mesh, leave it here first, then add it again.
      {leave === undefined ? null : <Command command={leave} label={LEAVE_COMMAND_LABEL} />}
    </Notice>
  );
}
