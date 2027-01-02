import { useQuery } from '@apollo/client/react';
import NoFamily from './NoFamily.tsx';
import ProfilePicker from './ProfilePicker.tsx';
import { FamilyDocument, MeDocument } from './queries.generated.ts';
import { ErrorAlert, Loading } from './ui.tsx';
import { useFocusNextHeading } from './useFocusNextHeading.ts';

/** A signed-in user with no family sets one up or asks to join one; everyone else picks who is reading. */
export default function Home() {
  const me = useQuery(MeDocument);
  const familyId = me.data?.me.familyId;
  const family = useQuery(FamilyDocument, { skip: !familyId });
  // Here, not in NoFamily: an approval replaces NoFamily with the family's page.
  const focusNextHeading = useFocusNextHeading();

  if (me.error) return <ErrorAlert error={me.error} onRetry={me.refetch} />;
  if (family.error) return <ErrorAlert error={family.error} onRetry={family.refetch} />;
  // Only while there is nothing to show yet. A refetch must not swap the page for a spinner, or the
  // screen someone is on would start over.
  if ((me.loading && !me.data) || (family.loading && !family.data)) return <Loading />;
  if (!familyId) return <NoFamily focusNextHeading={focusNextHeading} />;
  if (!family.data) return <Loading />;

  return <ProfilePicker familyName={family.data.family.name} profiles={family.data.family.profiles} />;
}
