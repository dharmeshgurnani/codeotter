'use client';

import * as React from 'react';

import { cn } from '@/lib/utils';
import { CopyButton } from '@/components/animate-ui/components/buttons/copy';
import { getStrictContext } from '@/lib/get-strict-context';

type CodeContextType = {
  code: string;
};

const [CodeProvider, useCode] =
  getStrictContext<CodeContextType>('CodeContext');

type CodeProps = React.ComponentProps<'div'> & {
  code: string;
};

function Code({ className, code, ...props }: CodeProps) {
  return (
    <CodeProvider value={{ code }}>
      <div
        className={cn(
          'relative flex flex-col overflow-hidden border bg-accent/50 rounded-lg',
          className,
        )}
        {...props}
      />
    </CodeProvider>
  );
}

type CodeHeaderProps = React.ComponentProps<'div'> & {
  icon?: React.ElementType;
  copyButton?: boolean;
  action?: React.ReactNode;
};

function CodeHeader({
  className,
  children,
  icon: Icon,
  copyButton = false,
  action,
  ...props
}: CodeHeaderProps) {
  const { code } = useCode();

  return (
    <div
      className={cn(
        'bg-accent shrink-0 gap-x-2 border-b border-border/75 dark:border-border/50 text-sm flex text-muted-foreground items-center px-4 w-full h-10',
        className,
      )}
      {...props}
    >
      {Icon && <Icon className="size-4" />}
      {children}
      {(copyButton || action) && (
        <div className="ml-auto -mr-1.5 flex items-center gap-1">
          {copyButton && (
            <CopyButton
              content={code}
              size="xs"
              variant="ghost"
              className="w-auto h-auto p-1.5"
            />
          )}
          {action}
        </div>
      )}
    </div>
  );
}

export {
  Code,
  CodeHeader,
  type CodeProps,
  type CodeHeaderProps,
};
