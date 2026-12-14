"use client";

import React, { useState } from "react";
import {
  Button,
  Input,
  NumberInput,
  Select,
  Textarea,
  Plate,
  Pill,
  Kicker,
  Num,
  StageMeter,
  Modal,
  useToast,
  HorizonLine,
} from "@/components/ui";
import { useAdminAuth } from "@/hooks/useAdminAuth";

function setCookieAndReload(value: string) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  if (value === "") {
    document.cookie = `ui=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
  } else {
    document.cookie = `ui=${value}; Path=/; Max-Age=2592000; SameSite=Lax${secure}`;
  }
  window.location.reload();
}

function SectionHeading({ children }: { children: string }) {
  return (
    <h2 className="font-display text-ink-bright text-xl mt-10 mb-3 border-b border-rim-hair pb-2">
      {children}
    </h2>
  );
}

function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="bg-surface text-ink-2 font-mono text-xs p-3 rounded-sm overflow-x-auto whitespace-pre-wrap border border-rim-hair mt-2">
      {children}
    </pre>
  );
}

function ButtonSection() {
  return (
    <section>
      <SectionHeading>Button</SectionHeading>
      <div className="flex flex-wrap gap-3 items-center">
        <Button variant="primary">Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="primary" size="sm">Small</Button>
        <Button variant="primary" size="lg">Large</Button>
        <Button variant="primary" loading>Loading</Button>
        <Button variant="primary" disabled>Disabled</Button>
      </div>
      <CodeBlock>{`import { Button } from "@/components/ui";

<Button variant="primary">Primary</Button>
<Button variant="secondary">Secondary</Button>
<Button variant="ghost">Ghost</Button>
<Button variant="danger">Danger</Button>
<Button variant="primary" size="sm">Small</Button>
<Button variant="primary" loading>Loading</Button>
<Button variant="primary" disabled>Disabled</Button>`}</CodeBlock>
    </section>
  );
}

function InputSection() {
  const [val, setVal] = useState("");
  return (
    <section>
      <SectionHeading>Input</SectionHeading>
      <div className="flex flex-col gap-3 max-w-sm">
        <Input id="demo-input" name="demo" value={val} onChange={setVal} placeholder="Default input" />
        <Input id="demo-input-error" name="demo-e" value="" onChange={() => {}} variant="error" error="This field is required" placeholder="Error state" />
        <Input id="demo-input-disabled" name="demo-d" value="Disabled value" onChange={() => {}} variant="disabled" />
      </div>
      <CodeBlock>{`import { Input } from "@/components/ui";

<Input id="field" name="field" value={val} onChange={setVal} placeholder="Placeholder" />
<Input id="field-e" name="field-e" value="" onChange={() => {}} variant="error" error="Required" />
<Input id="field-d" name="field-d" value="Value" onChange={() => {}} variant="disabled" />`}</CodeBlock>
    </section>
  );
}

function NumberInputSection() {
  const [num, setNum] = useState<number | "">("");
  return (
    <section>
      <SectionHeading>NumberInput</SectionHeading>
      <div className="flex flex-col gap-3 max-w-sm">
        <NumberInput id="demo-num" name="demo-num" value={num} onChange={setNum} suffix="kWh" placeholder="0" />
        <NumberInput id="demo-num-error" name="demo-num-e" value="" onChange={() => {}} variant="error" error="Value required" suffix="V" />
        <NumberInput id="demo-num-disabled" name="demo-num-d" value={48} onChange={() => {}} variant="disabled" suffix="V" />
      </div>
      <CodeBlock>{`import { NumberInput } from "@/components/ui";

<NumberInput id="field" name="field" value={num} onChange={setNum} suffix="kWh" />
<NumberInput id="field-e" name="field-e" value="" onChange={() => {}} variant="error" error="Required" />
<NumberInput id="field-d" name="field-d" value={48} onChange={() => {}} variant="disabled" suffix="V" />`}</CodeBlock>
    </section>
  );
}

function SelectSection() {
  const [sel, setSel] = useState("");
  const options = [
    { label: "Option A", value: "a" },
    { label: "Option B", value: "b" },
    { label: "Option C", value: "c" },
  ];
  return (
    <section>
      <SectionHeading>Select</SectionHeading>
      <div className="flex flex-col gap-3 max-w-sm">
        <Select id="demo-sel" name="demo-sel" value={sel} onChange={setSel} options={options} placeholder="Choose…" />
        <Select id="demo-sel-error" name="demo-sel-e" value="" onChange={() => {}} options={options} variant="error" error="Selection required" />
        <Select id="demo-sel-disabled" name="demo-sel-d" value="a" onChange={() => {}} options={options} variant="disabled" />
      </div>
      <CodeBlock>{`import { Select } from "@/components/ui";

const options = [{ label: "A", value: "a" }, { label: "B", value: "b" }];
<Select id="field" name="field" value={sel} onChange={setSel} options={options} placeholder="Choose…" />
<Select id="field-e" name="field-e" value="" onChange={() => {}} options={options} variant="error" error="Required" />
<Select id="field-d" name="field-d" value="a" onChange={() => {}} options={options} variant="disabled" />`}</CodeBlock>
    </section>
  );
}

function TextareaSection() {
  const [text, setText] = useState("");
  return (
    <section>
      <SectionHeading>Textarea</SectionHeading>
      <div className="flex flex-col gap-3 max-w-sm">
        <Textarea id="demo-ta" name="demo-ta" value={text} onChange={setText} placeholder="Auto-grows as you type…" />
        <Textarea id="demo-ta-error" name="demo-ta-e" value="" onChange={() => {}} variant="error" error="Description required" placeholder="Error state" />
        <Textarea id="demo-ta-disabled" name="demo-ta-d" value="Disabled content." onChange={() => {}} variant="disabled" />
      </div>
      <CodeBlock>{`import { Textarea } from "@/components/ui";

<Textarea id="field" name="field" value={text} onChange={setText} placeholder="Type here…" />
<Textarea id="field-e" name="field-e" value="" onChange={() => {}} variant="error" error="Required" />
<Textarea id="field-d" name="field-d" value="Value" onChange={() => {}} variant="disabled" />`}</CodeBlock>
    </section>
  );
}

function PlateSection() {
  return (
    <section>
      <SectionHeading>Plate</SectionHeading>
      <div className="flex flex-col gap-4">
        <Plate level={1} className="p-4">
          <p className="text-ink text-sm">Plate level 1 — default</p>
        </Plate>
        <Plate level={2} className="p-4">
          <p className="text-ink text-sm">Plate level 2 — raised surface</p>
        </Plate>
        <Plate level={1} accent="rim" className="p-4">
          <p className="text-ink text-sm">Plate level 1 with rim accent</p>
        </Plate>
        <Plate level={1} accent="warm" className="p-4">
          <p className="text-ink text-sm">Plate level 1 with warm accent</p>
        </Plate>
      </div>
      <CodeBlock>{`import { Plate } from "@/components/ui";

<Plate level={1}>Content</Plate>
<Plate level={2}>Raised content</Plate>
<Plate level={1} accent="rim">Rim accent</Plate>
<Plate level={1} accent="warm">Warm accent</Plate>`}</CodeBlock>
    </section>
  );
}

function PillSection() {
  return (
    <section>
      <SectionHeading>Pill</SectionHeading>
      <div className="flex flex-wrap gap-4">
        <Pill status="ok" label="Online" />
        <Pill status="warn" label="Degraded" />
        <Pill status="fault" label="Fault" />
        <Pill status="idle" label="Idle" />
      </div>
      <CodeBlock>{`import { Pill } from "@/components/ui";

<Pill status="ok" label="Online" />
<Pill status="warn" label="Degraded" />
<Pill status="fault" label="Fault" />
<Pill status="idle" label="Idle" />`}</CodeBlock>
    </section>
  );
}

function KickerSection() {
  return (
    <section>
      <SectionHeading>Kicker</SectionHeading>
      <div className="flex flex-col gap-2">
        <Kicker>Default (rim)</Kicker>
        <Kicker color="ink">Ink color</Kicker>
        <Kicker color="warm">Warm color</Kicker>
        <Kicker as="span">Rendered as span</Kicker>
      </div>
      <CodeBlock>{`import { Kicker } from "@/components/ui";

<Kicker>Default (rim)</Kicker>
<Kicker color="ink">Ink color</Kicker>
<Kicker color="warm">Warm color</Kicker>
<Kicker as="span">Rendered as span</Kicker>`}</CodeBlock>
    </section>
  );
}

function NumSection() {
  return (
    <section>
      <SectionHeading>Num</SectionHeading>
      <div className="flex flex-wrap gap-6 items-baseline">
        <Num size="xs">0.42</Num>
        <Num size="sm">1.23</Num>
        <Num size="md">456.78</Num>
        <Num size="lg">9000</Num>
        <Num size="xl">99,999</Num>
      </div>
      <div className="flex flex-wrap gap-6 items-baseline mt-3">
        <Num color="ink">ink</Num>
        <Num color="ink-bright">ink-bright</Num>
        <Num color="rim">rim</Num>
        <Num color="warm">warm</Num>
        <Num color="fault">fault</Num>
      </div>
      <div className="flex flex-wrap gap-6 items-baseline mt-3">
        <Num weight={400}>w400</Num>
        <Num weight={500}>w500</Num>
        <Num weight={600}>w600</Num>
        <Num weight={700}>w700</Num>
      </div>
      <CodeBlock>{`import { Num } from "@/components/ui";

<Num size="xl" color="rim" weight={600}>99,999</Num>
<Num size="sm" color="fault">0.00</Num>
<Num color="ink-bright" weight={700}>42</Num>`}</CodeBlock>
    </section>
  );
}

function StageMeterSection() {
  return (
    <section>
      <SectionHeading>StageMeter</SectionHeading>
      <div className="flex flex-col gap-4 max-w-xs">
        <div>
          <p className="text-ink-2 text-xs mb-1">stage=0 of 10</p>
          <StageMeter stage={0} label="Stage 0 of 10" />
        </div>
        <div>
          <p className="text-ink-2 text-xs mb-1">stage=5 of 10</p>
          <StageMeter stage={5} label="Stage 5 of 10" />
        </div>
        <div>
          <p className="text-ink-2 text-xs mb-1">stage=10 of 10</p>
          <StageMeter stage={10} label="Stage 10 of 10" />
        </div>
        <div>
          <p className="text-ink-2 text-xs mb-1">stage=8 of 20</p>
          <StageMeter stage={8} total={20} label="Stage 8 of 20" />
        </div>
      </div>
      <CodeBlock>{`import { StageMeter } from "@/components/ui";

<StageMeter stage={5} label="Commissioning step 5 of 10" />
<StageMeter stage={8} total={20} label="Step 8 of 20" />`}</CodeBlock>
    </section>
  );
}

function ModalSection() {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <SectionHeading>Modal</SectionHeading>
      <Button onClick={() => setOpen(true)}>Open modal</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Demo Modal">
        <p className="text-ink text-sm mb-4">
          This modal traps focus (Tab / Shift-Tab), closes on ESC or outside-click, and returns focus on dismiss.
        </p>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Close
        </Button>
      </Modal>
      <CodeBlock>{`import { Modal } from "@/components/ui";

const [open, setOpen] = useState(false);

<Button onClick={() => setOpen(true)}>Open</Button>
<Modal open={open} onClose={() => setOpen(false)} title="Title">
  <p>Content</p>
</Modal>`}</CodeBlock>
    </section>
  );
}

function ToastSection() {
  const toast = useToast();
  return (
    <section>
      <SectionHeading>Toast</SectionHeading>
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={() => toast.ok("Success", "Operation completed.")}>
          Fire ok toast
        </Button>
        <Button variant="secondary" onClick={() => toast.warn("Warning", "Check your inputs.")}>
          Fire warn toast
        </Button>
        <Button variant="danger" onClick={() => toast.fault("Error", "Something went wrong.")}>
          Fire fault toast
        </Button>
        <Button variant="ghost" onClick={() => toast.info("Info", "Here is some information.")}>
          Fire info toast
        </Button>
      </div>
      <CodeBlock>{`import { useToast } from "@/components/ui";

const toast = useToast();

toast.ok("Success", "Operation completed.");
toast.warn("Warning", "Check your inputs.");
toast.fault("Error", "Something went wrong.");
toast.info("Info", "Informational message.");`}</CodeBlock>
    </section>
  );
}

function HorizonLineSection() {
  return (
    <section>
      <SectionHeading>HorizonLine</SectionHeading>
      <div className="flex flex-col gap-6">
        <div>
          <p className="text-ink-2 text-xs mb-2">glow=true (default)</p>
          <HorizonLine />
        </div>
        <div>
          <p className="text-ink-2 text-xs mb-2">glow=false</p>
          <HorizonLine glow={false} />
        </div>
      </div>
      <CodeBlock>{`import { HorizonLine } from "@/components/ui";

<HorizonLine />
<HorizonLine glow={false} />
<HorizonLine className="my-4" />`}</CodeBlock>
    </section>
  );
}

export default function DevUiPageContent() {
  const { state } = useAdminAuth();

  if (state === "loading") {
    return (
      <main className="p-8">
        <Plate level={1} className="p-6">
          Loading…
        </Plate>
      </main>
    );
  }

  if (state === "unauthenticated") {
    if (typeof window !== "undefined") {
      window.location.href = "/auth/login?returnTo=/dev/ui";
    }
    return null;
  }

  if (state === "forbidden") {
    return (
      <main className="p-8">
        <Plate level={1} className="p-6">
          Access denied
        </Plate>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-bg-deep text-ink p-8 max-w-4xl mx-auto">
      <h1 className="font-display text-ink-bright text-3xl mb-2">
        UI Primitives
      </h1>
      <p className="text-ink-2 text-sm mb-6">
        Admin-only storybook. Not linked from nav (FR-dev-3).
      </p>

      <Plate level={1} className="p-4 mb-8">
        <p className="text-ink-2 text-xs mb-3 font-mono uppercase tracking-wider">
          A/B flag toggle (FR-dev-2)
        </p>
        <div className="flex flex-wrap gap-3">
          <Button variant="primary" onClick={() => setCookieAndReload("cosmic")}>
            Cosmic
          </Button>
          <Button variant="secondary" onClick={() => setCookieAndReload("legacy")}>
            Legacy
          </Button>
          <Button variant="ghost" onClick={() => setCookieAndReload("")}>
            System default
          </Button>
        </div>
      </Plate>

      <HorizonLine className="mb-8" />

      <ButtonSection />
      <InputSection />
      <NumberInputSection />
      <SelectSection />
      <TextareaSection />
      <PlateSection />
      <PillSection />
      <KickerSection />
      <NumSection />
      <StageMeterSection />
      <ModalSection />
      <ToastSection />
      <HorizonLineSection />
    </main>
  );
}
