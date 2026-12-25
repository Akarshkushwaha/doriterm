import { afterAll, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { ToastProvider } from "@doriface/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { HcConnection } from "@doriface/client";
import type { LayoutTab } from "./layout-model.ts";
import type { Layout } from "./use-layout.ts";

const { DesktopShell } = await import("./desktop-shell.tsx");
const { PhoneShell } = await import("./phone-shell.tsx");
const { layout, tab, noop } = await import("./shell-actions.fixture.ts");
const { layoutStore } = await import("./layout-store.ts");
const { FakeCore } = await import("../roster/fake-core.test-support.ts");

GlobalRegistrator.register();
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ["/"] }) });
const FAILED = "doc.get did not answer in time";
const IDS = { byName: new Map(), byId: new Map(), core: "core" };

const remoteTab: LayoutTab = {
  ...tab,
  key: "tb-remote",
  id: "tb-remote",
  machine: "build-box",
  spaceKey: "space:id-box:spc1",
};

const withTabs = (tabs: readonly LayoutTab[], unread: Layout["unread"]): Layout => ({
  ...layout,
  tabs,
  shown: tabs,
  active: tabs[0] ?? null,
  focused: tabs[0]?.panes[0] ?? null,
  unread,
});

const statusText = (container: HTMLElement): string =>
  [...container.querySelectorAll('[role="status"]')]
    .map((node) => node.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ");

async function mountDesktop(shown: Layout) {
  layoutStore.update({ sidebar: false });
  const connection = new FakeCore(`desktop-${Math.random()}`).connection() as unknown as HcConnection;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = async (next: Layout) => {
    await act(async () => {
      root.render(
        <RouterContextProvider router={router}>
          <ToastProvider>
            <DesktopShell
              connection={connection}
              terminals={[]}
              ids={IDS}
              loaded
              layout={next}
              spaceKeys={[]}
              onSelectSpace={noop}
              onNew={noop}
              newWaiting={null}
              onNewAgent={noop}
              onNewSpace={noop}
              onSplit={noop}
              onCloseTab={noop}
              onCloseTabs={noop}
              onClosePane={noop}
              onEnd={noop}
              onPalette={noop}
              onQuickOpen={noop}
              onSession={() => false}
            />
          </ToastProvider>
        </RouterContextProvider>,
      );
    });
  };
  await draw(shown);
  return {
    container,
    draw,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("desktop: this core's layout unread while another machine's tab is shown names the machine and why (#2446)", async () => {
  const view = await mountDesktop(withTabs([remoteTab], [{ machine: "studio", reason: FAILED }]));
  try {
    expect(view.container.textContent).toContain("Waiting for this terminal to start…");
    expect(statusText(view.container)).toContain("Could not read the tabs on studio");
    expect(statusText(view.container)).toContain(FAILED);
  } finally {
    await view.unmount();
  }
});

test("desktop: an added machine's layout unread while this core's tabs are shown names it and why (#2446)", async () => {
  const view = await mountDesktop(withTabs([tab], [{ machine: "build-box", reason: FAILED }]));
  try {
    expect(view.container.textContent).toContain("Waiting for this terminal to start…");
    expect(statusText(view.container)).toContain("Could not read the tabs on build-box");
    expect(statusText(view.container)).toContain(FAILED);
  } finally {
    await view.unmount();
  }
});

test("desktop: the notice goes away when the layout is read (#2446)", async () => {
  const view = await mountDesktop(withTabs([remoteTab], [{ machine: "studio", reason: FAILED }]));
  try {
    expect(statusText(view.container)).toContain(FAILED);
    await view.draw(withTabs([remoteTab, tab], []));
    expect(statusText(view.container)).not.toContain(FAILED);
    expect(view.container.textContent).not.toContain("Could not read the tabs on studio");
  } finally {
    await view.unmount();
  }
});

test("desktop: the empty workspace names the machine whose tabs could not be read (#2446)", async () => {
  const view = await mountDesktop(withTabs([], [{ machine: "studio", reason: FAILED }]));
  try {
    expect(view.container.textContent).toContain("Could not read the tabs on studio");
    expect(view.container.textContent).toContain(FAILED);
  } finally {
    await view.unmount();
  }
});

async function mountPhone(shown: Layout) {
  const connection = new FakeCore(`phone-${Math.random()}`).connection() as unknown as HcConnection;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const panelActions = {
    show: noop,
    showBeside: noop,
    openPanel: noop,
    closePanel: noop,
    setPanelProps: noop,
    answerGrant: noop,
    takeBack: noop,
  } as never;
  const draw = async (next: Layout) => {
    await act(async () => {
      root.render(
        <RouterContextProvider router={router}>
          <ToastProvider>
            <PhoneShell
              connection={connection}
              terminals={[]}
              ids={IDS}
              open={null}
              space={null}
              pushed={false}
              terminalPushed={false}
              section="spaces"
              onSection={noop}
              panes={[]}
              tabTitle={null}
              onOpen={noop}
              onBack={noop}
              onLeave={noop}
              backTo={null}
              onSpaceBack={noop}
              onNew={noop}
              newWaiting={null}
              onNewInSpace={noop}
              onCloseTab={noop}
              sheet={false}
              onSheet={noop}
              onPalette={noop}
              onSession={() => false}
              folder={null}
              file={null}
              onFolder={noop}
              onFile={noop}
              changes={false}
              changesView={null}
              onSpaceTab={noop}
              onSplit={noop}
              panel={null}
              layout={next}
              panelActions={panelActions}
              onOpenPanel={noop}
              recent={null}
            />
          </ToastProvider>
        </RouterContextProvider>,
      );
    });
  };
  await draw(shown);
  return {
    container,
    draw,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

test("phone: the Spaces screen shows a failed layout read with its machine and why, and clears once read (#2446)", async () => {
  const view = await mountPhone(withTabs([], [{ machine: "studio", reason: FAILED }]));
  try {
    expect(view.container.textContent).toContain("Spaces");
    expect(statusText(view.container)).toContain("Could not read the tabs on studio");
    expect(statusText(view.container)).toContain(FAILED);
    await view.draw(withTabs([], []));
    expect(statusText(view.container)).not.toContain(FAILED);
    expect(view.container.textContent).not.toContain("Could not read the tabs on studio");
  } finally {
    await view.unmount();
  }
});
