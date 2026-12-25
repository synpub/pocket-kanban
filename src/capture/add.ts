import { addCard } from '../board/actions';
import { settings } from '../settings/settings';
import { loadBoard, commit } from '../storage/boards';
import { linkText, type Page } from './page';
import { rememberPlace, type CardPlace } from './place';

/** Adds a card to a column, at the end unless the user wants new ones at the top. The boards open in the tabs show it at once. */
export async function capture(place: CardPlace, { title, link }: Page): Promise<void> {
  const { state } = await loadBoard(place.board);
  await commit(place.board, addCard(state, place.col, title, settings().newCards === 'top' ? 0 : Infinity, linkText(link)).ops);
  await rememberPlace(place);
}
