import { addCard } from '../board/actions';
import { loadBoard, commit } from '../storage/boards';
import { linkText, type Page } from './page';
import { rememberPlace, type CardPlace } from './place';

/** Adds a card at the end of a column. The boards open in the tabs show it at once. */
export async function capture(place: CardPlace, { title, link }: Page): Promise<void> {
  const { state } = await loadBoard(place.board);
  await commit(place.board, addCard(state, place.col, title, Infinity, linkText(link)).ops);
  await rememberPlace(place);
}
