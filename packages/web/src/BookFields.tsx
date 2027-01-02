import { MAX_TITLE_CHARACTERS } from '@gnl-books/limits';
import { Flex, Grid, TextArea, TextField } from '@radix-ui/themes';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import type { BookFieldValues, FieldProblem } from './bookFields.ts';
import { focusProblem, showWholeAfterTab } from './focus.ts';
import { Alert, Field } from './ui.tsx';

type RefusalAttributes = { 'aria-invalid': boolean; 'aria-describedby': string | undefined };

function RefusableField({
  label,
  problem,
  children,
}: {
  label: string;
  problem: FieldProblem | null;
  children: (refusal: RefusalAttributes) => ReactNode;
}) {
  const problemId = useId();
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!problem) return;
    const box = container.current!.querySelector<HTMLElement>('input, textarea')!;
    // Open first: what is inside a closed one cannot take the focus.
    const details = box.closest('details');
    if (details) details.open = true;
    focusProblem(box);
  }, [problem]);

  return (
    <Flex ref={container} direction="column" gap="2" className="below-header">
      {/* The message stays outside the label, or it would be part of the box's name. */}
      <Field label={label}>
        {children({ 'aria-invalid': problem !== null, 'aria-describedby': problem ? problemId : undefined })}
      </Field>
      {problem && (
        <div id={problemId}>
          <Alert>{problem.message}</Alert>
        </div>
      )}
    </Flex>
  );
}

export default function BookFields({
  values,
  onChange,
  problem,
  onProblemRetyped,
  titleRef,
}: {
  values: BookFieldValues;
  onChange: (values: BookFieldValues) => void;
  /** A new object each time it is refused, so that the box takes the focus each time. */
  problem: FieldProblem | null;
  onProblemRetyped: () => void;
  titleRef?: Ref<HTMLInputElement>;
}) {
  const [openAtFirst] = useState(() => Boolean(values.subtitle || values.publisher || values.description));
  const problemAt = (field: keyof BookFieldValues) => (problem?.field === field ? problem : null);
  const set = (field: keyof BookFieldValues) => (event: { target: { value: string } }) => {
    if (problemAt(field)) onProblemRetyped();
    onChange({ ...values, [field]: event.target.value });
  };

  return (
    <>
      <RefusableField label="Title" problem={problemAt('title')}>
        {(refusal) => (
          <TextField.Root
            {...refusal}
            ref={titleRef}
            size="3"
            value={values.title}
            maxLength={MAX_TITLE_CHARACTERS}
            onChange={set('title')}
          />
        )}
      </RefusableField>
      <RefusableField label="Authors, separated by commas" problem={problemAt('authors')}>
        {(refusal) => <TextField.Root {...refusal} size="3" value={values.authors} onChange={set('authors')} />}
      </RefusableField>
      <Grid columns={{ initial: '1', sm: '2' }} gap="4">
        <RefusableField label="Pages (optional)" problem={problemAt('pages')}>
          {(refusal) => (
            <TextField.Root {...refusal} size="3" value={values.pages} inputMode="numeric" onChange={set('pages')} />
          )}
        </RefusableField>
        <RefusableField label="Year published (optional)" problem={problemAt('year')}>
          {(refusal) => (
            <TextField.Root {...refusal} size="3" value={values.year} inputMode="numeric" onChange={set('year')} />
          )}
        </RefusableField>
      </Grid>
      {/* No maxLength inside: it would cut a pasted text short without a word. */}
      <details className="more-details" open={openAtFirst}>
        <summary>More details</summary>
        <Flex direction="column" gap="4">
          <RefusableField label="Subtitle (optional)" problem={problemAt('subtitle')}>
            {(refusal) => <TextField.Root {...refusal} size="3" value={values.subtitle} onChange={set('subtitle')} />}
          </RefusableField>
          <RefusableField label="Publisher (optional)" problem={problemAt('publisher')}>
            {(refusal) => <TextField.Root {...refusal} size="3" value={values.publisher} onChange={set('publisher')} />}
          </RefusableField>
          <RefusableField label="Description (optional)" problem={problemAt('description')}>
            {(refusal) => (
              <TextArea
                {...refusal}
                size="3"
                rows={5}
                value={values.description}
                onChange={set('description')}
                onKeyUp={showWholeAfterTab}
              />
            )}
          </RefusableField>
        </Flex>
      </details>
    </>
  );
}
