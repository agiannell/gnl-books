import { useApolloClient, useQuery } from '@apollo/client/react';
import { DownloadIcon } from '@radix-ui/react-icons';
import { Text } from '@radix-ui/themes';
import { useState } from 'react';
import { downloadTextFile, exportFileName } from './download.ts';
import { ExportGoodreadsCsvDocument, SettingsProfilesDocument } from './queries.generated.ts';
import { Alert, ErrorAlert, FocusKeepingButton, Loading, Panel, Status } from './ui.tsx';
import { useEdit } from './useEdit.ts';

/** A reader's whole shelf as a file Goodreads can import: for a child who grows up and gets their own account. */
export default function ExportSection() {
  const client = useApolloClient();
  const { data, error, refetch } = useQuery(SettingsProfilesDocument, { fetchPolicy: 'cache-and-network' });
  const { run, busy, error: exportError } = useEdit();
  const [downloading, setDownloading] = useState<string | null>(null);

  async function exportFor(id: string, name: string) {
    setDownloading(null);
    await run(async () => {
      const result = await client.mutate({
        mutation: ExportGoodreadsCsvDocument,
        variables: { profileId: id },
      });
      const csv = result.data?.exportGoodreadsCsv;
      if (csv === undefined) throw new Error('The API sent no file');
      const fileName = exportFileName(name);
      downloadTextFile(fileName, csv);
      setDownloading(fileName);
    });
  }

  return (
    <Panel id="export-heading" title="Export books">
      <Text color="gray">
        Save a reader’s books as a file that Goodreads can import. Dates without a day are left out, because the file
        only has room for full dates.
      </Text>
      {error && <ErrorAlert error={error} onRetry={refetch} />}
      {!error && !data && <Loading />}
      {data && (
        <ul className="card-list">
          {data.family.profiles.map((profile) => (
            <li key={profile.id}>
              <FocusKeepingButton
                type="button"
                variant="soft"
                highContrast
                size="3"
                unavailable={busy}
                onClick={() => void exportFor(profile.id, profile.name)}
              >
                <DownloadIcon aria-hidden="true" />
                Download books for {profile.name}
              </FocusKeepingButton>
            </li>
          ))}
        </ul>
      )}
      {downloading && <Status>Downloading {downloading}</Status>}
      {exportError && <Alert>{exportError}</Alert>}
    </Panel>
  );
}
