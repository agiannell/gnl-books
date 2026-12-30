import { MAX_TITLE_CHARACTERS } from '@gnl-books/limits';
import { Flex, Grid, TextArea, TextField } from '@radix-ui/themes';
import { type Ref, useEffect, useRef, useState } from 'react';
import type { BookFieldValues, FieldProblem } from './bookFields.ts';
import { showWholeAfterTab } from './focus.ts';
import { Field } from './ui.tsx';

export default function BookFields({
  values,
  onChange,
  problem,
  titleRef,
}: {
  values: BookFieldValues;
  onChange: (values: BookFieldValues) => void;
  /** A new object each time it is refused, so that the box takes the focus each time. */
  problem: FieldProblem | null;
  titleRef?: Ref<HTMLInputElement>;
}) {
  const [openAtFirst] = useState(() => Boolean(values.subtitle || values.publisher || values.description));
  const moreDetails = useRef<HTMLDetailsElement>(null);
  const subtitle = useRef<HTMLInputElement>(null);
  const publisher = useRef<HTMLInputElement>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  const set = (field: keyof BookFieldValues) => (event: { target: { value: string } }) =>
    onChange({ ...values, [field]: event.target.value });

  useEffect(() => {
    if (!problem?.detail) return;
    // Open first: what is inside a closed one cannot take the focus.
    moreDetails.current!.open = true;
    ({ subtitle, publisher, description })[problem.detail].current?.focus();
  }, [problem]);

  return (
    <>
      <Field label="Title">
        <TextField.Root
          ref={titleRef}
          size="3"
          value={values.title}
          maxLength={MAX_TITLE_CHARACTERS}
          onChange={set('title')}
        />
      </Field>
      <Field label="Authors, separated by commas">
        <TextField.Root size="3" value={values.authors} onChange={set('authors')} />
      </Field>
      <Grid columns={{ initial: '1', sm: '2' }} gap="4">
        <Field label="Pages (optional)">
          <TextField.Root size="3" value={values.pages} inputMode="numeric" onChange={set('pages')} />
        </Field>
        <Field label="Year published (optional)">
          <TextField.Root size="3" value={values.year} inputMode="numeric" onChange={set('year')} />
        </Field>
      </Grid>
      {/* No maxLength inside: it would cut a pasted text short without a word. */}
      <details ref={moreDetails} className="more-details" open={openAtFirst}>
        <summary>More details</summary>
        <Flex direction="column" gap="4">
          <Field label="Subtitle (optional)">
            <TextField.Root ref={subtitle} size="3" value={values.subtitle} onChange={set('subtitle')} />
          </Field>
          <Field label="Publisher (optional)">
            <TextField.Root ref={publisher} size="3" value={values.publisher} onChange={set('publisher')} />
          </Field>
          <Field label="Description (optional)">
            <TextArea
              ref={description}
              size="3"
              rows={5}
              value={values.description}
              onChange={set('description')}
              onKeyUp={showWholeAfterTab}
            />
          </Field>
        </Flex>
      </details>
    </>
  );
}
