/** `Book.id` is nullable only because a search hit shares the type; a book on a shelf always has one. */
export const idOfShelvedBook = ({ id }: { id: string | null }): string => id!;
