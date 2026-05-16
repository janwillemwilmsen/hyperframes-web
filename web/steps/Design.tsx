import { GeneratedDoc } from "./GeneratedDoc";

export function Design({
  slug,
  onArtifactsChanged,
}: {
  slug: string;
  onArtifactsChanged: () => Promise<void> | void;
}) {
  return (
    <GeneratedDoc
      slug={slug}
      doc="design"
      stepNumber={3}
      title="Design"
      subtitle="Brand reference: palette, typography, mood, do's and don'ts. Editable — every later step consults this file before making a visual choice."
      onArtifactsChanged={onArtifactsChanged}
    />
  );
}
