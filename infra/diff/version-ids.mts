import { isDeepStrictEqual } from 'node:util';

type Resource = { Type: string; Properties?: any };
type Template = { Resources: Record<string, Resource> };

const HASH_LENGTH = 32;

// CDK hashes the account into a Lambda version's logical ID, so an unchanged function looks replaced.
export function alignVersionIds(liveText: string, synthText: string): string {
  const live: Template = JSON.parse(liveText);
  const synth: Template = JSON.parse(synthText);
  const versionsOnlyIn = (template: Template, other: Template) =>
    Object.keys(template.Resources).filter(
      (id) => template.Resources[id]!.Type === 'AWS::Lambda::Version' && !(id in other.Resources),
    );

  let aligned = liveText;
  for (const liveId of versionsOnlyIn(live, synth)) {
    const synthId = versionsOnlyIn(synth, live).find(
      (id) => id.slice(0, -HASH_LENGTH) === liveId.slice(0, -HASH_LENGTH),
    );
    if (!synthId) continue;

    const functionId: string = synth.Resources[synthId]!.Properties.FunctionName.Ref;
    const unchanged = isDeepStrictEqual(
      live.Resources[functionId]?.Properties,
      synth.Resources[functionId]?.Properties,
    );
    if (unchanged) aligned = aligned.replaceAll(liveId, synthId);
  }
  return aligned;
}
