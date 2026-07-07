import { RpcException } from '@nestjs/microservices';
import { ProjectSvcController } from './project-svc.controller';

describe('ProjectSvcController', () => {
  let projectSvcController: ProjectSvcController;

  beforeEach(async () => {
    // Minimal controller instance with mocked deps: we only test orgId validation.
    projectSvcController = new ProjectSvcController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { assertViewAccess: jest.fn(), computeProgress: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('GET_BY_ID requires orgId', async () => {
    await expect(
      projectSvcController.getById({
        userId: 'u1',
        orgId: '',
        id: 'p1',
        authRole: 'member',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });

  it('GET_STATS requires orgId', async () => {
    await expect(
      projectSvcController.getProjectStats({
        userId: 'u1',
        orgId: '',
        projectId: 'p1',
        authRole: 'member',
      }),
    ).rejects.toBeInstanceOf(RpcException);
  });
});
