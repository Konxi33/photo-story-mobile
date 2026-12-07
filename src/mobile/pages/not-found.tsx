// 404：手机上没有地址栏，走到这一页通常不是「链接打错了」，
// 而是应用里某个入口指向了一个已经被删掉的页面（比如删掉的项目）。
//
// 所以这页只做三件事：说清发生了什么、别让人猜、给一条回得去的路。
// 顶部保留返回按钮，是因为多数人第一反应是「退回去」，而不是读说明。

import { useNavigate } from 'react-router-dom';

import { ROUTES } from '@/core/config/app';
import { MobileHeader, PageBottom } from '@/mobile/shell/app-frame';
import { Icon } from '@/mobile/ui/icons';
import { Button, EmptyState } from '@/mobile/ui';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <>
      <MobileHeader title="页面不存在" back />
      <EmptyState
        icon={<Icon.info size={30} />}
        title="页面不存在"
        description="这个地址在手机版里没有对应的页面，可能是入口已经改过，或者原来那条内容已经被删除了。"
        action={
          <Button block onClick={() => navigate(ROUTES.home)}>
            回到主页
          </Button>
        }
      />
      <PageBottom extra={8} />
    </>
  );
}
