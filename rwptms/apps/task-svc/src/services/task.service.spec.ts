import { RpcException } from '@nestjs/microservices';
import { TaskService } from './task.service';

describe('TaskService.findOneOrThrow', () => {
  const orgA = '11111111-1111-1111-1111-111111111111';
  const orgB = '22222222-2222-2222-2222-222222222222';
  const issueId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

  const issueRepo = {
    findOne: jest.fn(),
  };

  const service = new TaskService(
    {} as never,
    issueRepo as never,
    {} as never,
    {} as never,
    { send: jest.fn() } as never,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('throws NOT_FOUND when issue belongs to another org', async () => {
    issueRepo.findOne.mockResolvedValue(null);

    await expect(service.findOneOrThrow(issueId, orgA)).rejects.toMatchObject({
      error: expect.objectContaining({ code: 'NOT_FOUND' }),
    });

    expect(issueRepo.findOne).toHaveBeenCalledWith({
      where: { id: issueId, organizationId: orgA },
    });
  });

  it('returns issue when org matches', async () => {
    const issue = { id: issueId, organizationId: orgA, projectId: 'p1' };
    issueRepo.findOne.mockResolvedValue(issue);

    await expect(service.findOneOrThrow(issueId, orgA)).resolves.toEqual(issue);
  });

  it('requires organizationId', async () => {
    await expect(service.findOneOrThrow(issueId, '')).rejects.toBeInstanceOf(
      RpcException,
    );
    expect(issueRepo.findOne).not.toHaveBeenCalled();
  });

  it('scopes by projectId when provided', async () => {
    issueRepo.findOne.mockResolvedValue(null);
    await expect(
      service.findOneOrThrow(issueId, orgB, 'project-1'),
    ).rejects.toBeDefined();
    expect(issueRepo.findOne).toHaveBeenCalledWith({
      where: { id: issueId, organizationId: orgB, projectId: 'project-1' },
    });
  });
});
