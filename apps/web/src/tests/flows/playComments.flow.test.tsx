import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api';
import { renderApp, stubMediaPlayback } from '../shell/harness';

const ASSET = '/app/film/asset-westmoor-1?game=game-w10';

describe('flow: play comments', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  async function openPlayOne(user: ReturnType<typeof userEvent.setup>) {
    const view = renderApp(ASSET, { signedInAs: 'user-oc' });
    await user.click(await screen.findByRole('option', { name: /^#1 / }));
    const panel = await screen.findByRole('region', { name: /Comments on play 1/ });
    await within(panel).findByText(/Safety rotates late/);
    return { ...view, panel };
  }

  it('shows seeded threads with the open count, then posts, replies, resolves and reopens', async () => {
    const user = userEvent.setup();
    const { panel } = await openPlayOne(user);
    expect(within(panel).getByRole('heading', { level: 3 })).toHaveTextContent('(1 open)');
    expect(within(panel).getByText(/Add it to the opening script review/)).toBeInTheDocument();

    await user.type(within(panel).getByLabelText('New comment'), 'Guard pulled late');
    await user.click(within(panel).getByRole('button', { name: 'Post comment' }));
    await within(panel).findByText('Guard pulled late');
    expect(within(panel).getByRole('heading', { level: 3 })).toHaveTextContent('(2 open)');
    expect(within(panel).getByLabelText('New comment')).toHaveValue('');
    expect(within(panel).getAllByRole('status').map((s) => s.textContent).join(' ')).toMatch(/Posted/);

    await user.click(within(panel).getAllByRole('button', { name: /^Reply to comment/ })[0]!);
    await user.type(within(panel).getByLabelText(/^Reply to Marcus Ellery/), 'Will do');
    await user.click(within(panel).getByRole('button', { name: 'Post reply' }));
    await within(panel).findByText('Will do');

    await user.click(within(panel).getAllByRole('button', { name: /^Resolve thread from Marcus Ellery/ })[0]!);
    await waitFor(() => expect(within(panel).getByRole('heading', { level: 3 })).toHaveTextContent('(1 open)'));
    await user.click(within(panel).getByRole('button', { name: /^Reopen thread from Marcus Ellery/ }));
    await waitFor(() => expect(within(panel).getByRole('heading', { level: 3 })).toHaveTextContent('(2 open)'));
    // the play list stayed mounted through every refresh
    expect(screen.getByRole('option', { name: /^#1 / })).toBeInTheDocument();
  });

  it('keeps an unposted comment after navigating away and back', async () => {
    const user = userEvent.setup();
    const { panel, router } = await openPlayOne(user);
    await user.type(within(panel).getByLabelText('New comment'), 'Come back to this');
    await act(async () => {
      await router.navigate('/app/film?game=game-w10');
    });
    await screen.findByRole('heading', { level: 1, name: /^Our Team Film$/ });
    await act(async () => {
      await router.navigate(ASSET);
    });
    await user.click(await screen.findByRole('option', { name: /^#1 / }));
    const again = await screen.findByRole('region', { name: /Comments on play 1/ });
    await waitFor(() => expect(within(again).getByLabelText('New comment')).toHaveValue('Come back to this'));
    expect(within(again).getByTestId('play-comment-draft-kept')).toBeInTheDocument();
  });

  it('a failed post says so and keeps the text', async () => {
    const user = userEvent.setup();
    const { panel, api } = await openPlayOne(user);
    const original = api.playComments.create;
    api.playComments.create = async () => {
      throw new ApiError('internal', 'The server could not save the comment.', 500);
    };
    await user.type(within(panel).getByLabelText('New comment'), 'Do not lose me');
    await user.click(within(panel).getByRole('button', { name: 'Post comment' }));
    await waitFor(() => expect(within(panel).getByRole('alert')).toHaveTextContent(/could not save the comment/));
    expect(within(panel).getByLabelText('New comment')).toHaveValue('Do not lose me');
    api.playComments.create = original;
    await user.click(within(panel).getByRole('button', { name: 'Post comment' }));
    await within(panel).findByText('Do not lose me');
  });
});
