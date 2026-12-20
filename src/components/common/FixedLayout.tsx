import { Box, useWindowSize } from "ink";

interface FixedLayoutProps {
  header: React.ReactNode;
  content: React.ReactNode;
  footer: React.ReactNode;
  headerHeight?: number;
  footerHeight?: number;
  minContentHeight?: number;
}

export function FixedLayout({
  header,
  content,
  footer,
  headerHeight = 10,
  footerHeight = 6,
  minContentHeight = 4,
}: FixedLayoutProps): React.ReactElement {
  const { rows } = useWindowSize();

  const calculatedContentHeight = Math.max(minContentHeight, rows - headerHeight - footerHeight);

  return (
    <Box flexDirection="column" height={rows}>
      <Box flexDirection="column" flexShrink={0}>
        {header}
      </Box>
      <Box flexDirection="column" height={calculatedContentHeight} overflowY="hidden">
        {content}
      </Box>
      <Box flexDirection="column" flexShrink={0}>
        {footer}
      </Box>
    </Box>
  );
}
