import { GeneratedDoc } from "./GeneratedDoc";
import { ApplyTimingsPanel } from "../components/ApplyTimingsPanel";

export function Script({
  slug,
  onArtifactsChanged,
}: {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}) {
  return (
    <>
      <GeneratedDoc
        slug={slug}
        doc="script"
        stepNumber={4}
        title="Script"
        subtitle="Narration text with hook, story, proof, and CTA. The narration step (step 6) reads this verbatim into TTS."
        onArtifactsChanged={onArtifactsChanged}
      />
      <div className="mx-auto max-w-6xl px-8 pb-8">
        <ApplyTimingsPanel
          slug={slug}
          target="script"
          onApplied={onArtifactsChanged}
        />
      </div>
    </>
  );
}
