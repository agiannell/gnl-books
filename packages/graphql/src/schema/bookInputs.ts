import { builder } from './builder';

// A book the catalog could not find, entered by hand.
export const ManualBookInput = builder.inputType('ManualBookInput', {
  fields: (t) => ({
    title: t.string(),
    authors: t.stringList(),
    subtitle: t.string({ required: false }),
    pages: t.int({ required: false }),
    releaseYear: t.int({ required: false }),
    isbn13: t.string({ required: false }),
    isbn10: t.string({ required: false }),
    publisher: t.string({ required: false }),
    description: t.string({ required: false }),
  }),
});
