import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EventLogo, RoleIcon } from '@/bundle/graphics/components/replaceable-graphics-images';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

const rect = (x: number, y: number, width: number, height: number): DesignRect => ({
  x,
  y,
  width,
  height,
});

describe('外部 graphics 素材', () => {
  it('イベントロゴは未設定時は DIV の role=img で中立 fallback を描画する', () => {
    render(<EventLogo rect={rect(12, 34, 56, 78)} testId="event-logo" />);

    const logo = screen.getByTestId('event-logo');
    expect(logo.tagName).toBe('DIV');
    expect(logo.getAttribute('role')).toBe('img');
  });

  it('イベントロゴは読み込み失敗後も URL の A→B→A 切替ごとに新規試行する', () => {
    const logoRect = rect(12, 34, 56, 78);
    const { rerender } = render(
      <EventLogo
        rect={logoRect}
        testId="event-logo"
        graphicsAssets={{ eventLogoUrl: 'https://cdn.example.test/a.png' }}
      />,
    );
    const firstAttempt = screen.getByTestId('event-logo');
    expect(firstAttempt.tagName).toBe('IMG');
    expect(firstAttempt.getAttribute('src')).toBe('https://cdn.example.test/a.png');

    fireEvent.error(firstAttempt);
    expect(screen.getByTestId('event-logo').tagName).toBe('DIV');

    rerender(
      <EventLogo
        rect={logoRect}
        testId="event-logo"
        graphicsAssets={{ eventLogoUrl: 'https://cdn.example.test/b.png' }}
      />,
    );
    const secondAttempt = screen.getByTestId('event-logo');
    expect(secondAttempt.tagName).toBe('IMG');
    expect(secondAttempt.getAttribute('src')).toBe('https://cdn.example.test/b.png');
    fireEvent.error(secondAttempt);
    expect(screen.getByTestId('event-logo').tagName).toBe('DIV');

    rerender(
      <EventLogo
        rect={logoRect}
        testId="event-logo"
        graphicsAssets={{ eventLogoUrl: 'https://cdn.example.test/a.png' }}
      />,
    );
    const retry = screen.getByTestId('event-logo');
    expect(retry.tagName).toBe('IMG');
    expect(retry.getAttribute('src')).toBe('https://cdn.example.test/a.png');
    expect(retry).not.toBe(firstAttempt);
  });

  it('役割アイコンは未設定 fallback と設定済み画像を切り替えても DIV/IMG の表示を保ち、失敗後に再試行する', () => {
    const runnerRect = rect(20, 9, 71.82, 49.258);
    const commentatorRect = rect(20, 7.567, 71.82, 53.859);
    const { rerender } = render(
      <>
        <RoleIcon rect={runnerRect} role="runner" testId="runner-icon" />
        <RoleIcon rect={commentatorRect} role="commentator" testId="commentator-icon" />
      </>,
    );

    const runnerFallback = screen.getByTestId('runner-icon');
    const commentatorFallback = screen.getByTestId('commentator-icon');
    expect(runnerFallback.tagName).toBe('DIV');
    expect(commentatorFallback.tagName).toBe('DIV');

    rerender(
      <>
        <RoleIcon
          rect={runnerRect}
          role="runner"
          testId="runner-icon"
          graphicsAssets={{ runnerIconUrl: 'https://cdn.example.test/a-runner.png' }}
        />
        <RoleIcon
          rect={commentatorRect}
          role="commentator"
          testId="commentator-icon"
          graphicsAssets={{ commentatorIconUrl: 'https://cdn.example.test/commentator.png' }}
        />
      </>,
    );
    const firstRunnerAttempt = screen.getByTestId('runner-icon');
    const commentatorImage = screen.getByTestId('commentator-icon');
    expect(firstRunnerAttempt.tagName).toBe('IMG');
    expect(firstRunnerAttempt.getAttribute('src')).toBe('https://cdn.example.test/a-runner.png');
    expect(commentatorImage.tagName).toBe('IMG');
    expect(commentatorImage.getAttribute('src')).toBe('https://cdn.example.test/commentator.png');

    fireEvent.error(firstRunnerAttempt);
    expect(screen.getByTestId('runner-icon').tagName).toBe('DIV');

    rerender(
      <>
        <RoleIcon
          rect={runnerRect}
          role="runner"
          testId="runner-icon"
          graphicsAssets={{ runnerIconUrl: 'https://cdn.example.test/b-runner.png' }}
        />
        <RoleIcon
          rect={commentatorRect}
          role="commentator"
          testId="commentator-icon"
          graphicsAssets={{ commentatorIconUrl: 'https://cdn.example.test/commentator.png' }}
        />
      </>,
    );
    const secondRunnerAttempt = screen.getByTestId('runner-icon');
    expect(secondRunnerAttempt.tagName).toBe('IMG');
    expect(secondRunnerAttempt.getAttribute('src')).toBe('https://cdn.example.test/b-runner.png');
    fireEvent.error(secondRunnerAttempt);
    expect(screen.getByTestId('runner-icon').tagName).toBe('DIV');

    rerender(
      <>
        <RoleIcon
          rect={runnerRect}
          role="runner"
          testId="runner-icon"
          graphicsAssets={{ runnerIconUrl: 'https://cdn.example.test/a-runner.png' }}
        />
        <RoleIcon
          rect={commentatorRect}
          role="commentator"
          testId="commentator-icon"
          graphicsAssets={{ commentatorIconUrl: 'https://cdn.example.test/commentator.png' }}
        />
      </>,
    );
    const runnerRetry = screen.getByTestId('runner-icon');
    expect(runnerRetry.tagName).toBe('IMG');
    expect(runnerRetry.getAttribute('src')).toBe('https://cdn.example.test/a-runner.png');
    expect(runnerRetry).not.toBe(firstRunnerAttempt);
  });
});
