import type { PerformerId } from '@/domain/performer/performer-id';
import { createPerformerId } from '@/domain/performer/performer-id';
import type { PerformerRole } from '@/domain/performer/performer-role';
import { createPerformerRole } from '@/domain/performer/performer-role';
import type { Result } from '@/domain/shared/result';
import { err, isErr, isOk, ok } from '@/domain/shared/result';

export type PerformerDTO = {
  readonly id: string;
  readonly displayName: string;
  readonly role: PerformerRole;
  readonly x?: string;
  readonly streamingChannel?: string;
};

export type CreatePerformerParams = {
  readonly id: string;
  readonly displayName: string;
  readonly role: string;
  readonly x?: string;
  readonly streamingChannel?: string;
};

type PerformerProps = {
  readonly id: PerformerId;
  readonly displayName: string;
  readonly role: PerformerRole;
  readonly x: string | undefined;
  readonly streamingChannel: string | undefined;
};

export class Performer {
  private constructor(private readonly props: PerformerProps) {}

  static create(params: CreatePerformerParams): Result<Performer, readonly string[]> {
    const idResult = createPerformerId(params.id);
    const roleResult = createPerformerRole(params.role);
  
    if (!isOk(idResult) || !isOk(roleResult)) {
      return err([
        ...(isErr(idResult) ? [idResult.error.message] : []),
        ...(isErr(roleResult) ? [roleResult.error.message] : []),
      ]);
    }
  
    return ok(
      new Performer({
        id: idResult.data,
        displayName: params.displayName,
        role: roleResult.data,
        x: params.x,
        streamingChannel: params.streamingChannel,
      }),
    );
  }

  get id(): PerformerId {
    return this.props.id;
  }

  get displayName(): string {
    return this.props.displayName;
  }

  get role(): PerformerRole {
    return this.props.role;
  }

  toSnapshot(): PerformerDTO {
    return {
      id: this.props.id,
      displayName: this.props.displayName,
      role: this.props.role,
      ...(this.props.x !== undefined ? { x: this.props.x } : {}),
      ...(this.props.streamingChannel !== undefined
        ? { streamingChannel: this.props.streamingChannel }
        : {}),
    };
  }
}

