import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MessageCard } from './MessageCard';
import { renderAt } from '../../test/helpers';

describe('MessageCard', () => {
  it('shows the heading, then what it holds', () => {
    renderAt(<MessageCard title="Project not found"><p>It may have been deleted.</p></MessageCard>);
    expect(screen.getByRole('heading', { level: 1, name: 'Project not found' })).toBeInTheDocument();
    expect(screen.getByText('It may have been deleted.')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ends with a link home when asked', () => {
    renderAt(<MessageCard title="Gone" backHome><p>Text</p></MessageCard>);
    const link = screen.getByRole('link', { name: 'Back to home' });
    expect(link).toHaveAttribute('href', '/');
    expect(link.previousElementSibling).toHaveTextContent('Text');
  });

  it('can announce itself as an alert', () => {
    renderAt(<MessageCard title="This page couldn't be shown" role="alert" />);
    expect(screen.getByRole('alert')).toHaveTextContent("This page couldn't be shown");
  });
});
