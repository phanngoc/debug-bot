# Debug History VS Code Extension

A VS Code extension for creating debug history with Claude orchestration and MCP servers. This extension helps developers track, reproduce, and resolve debugging issues through automated testing and AI-powered analysis.

## Features

- **Issue Creation**: Create debug issues directly from your code with context awareness
- **Debug Issues Tree View**: Organize and view all debug issues in the VS Code explorer
- **Issue Detail Panel**: Comprehensive webview panel for managing individual issues
- **Automated Reproduction**: Run automated tests to reproduce issues using Playwright
- **Claude Integration**: AI-powered analysis and orchestration for debugging workflows
- **MCP Server Integration**: Connect to MySQL and Playwright MCP servers for data persistence and test execution

## Installation

### Prerequisites

- VS Code 1.74.0 or higher
- Node.js 16.x or higher
- TypeScript 4.9.4 or higher

### Development Setup

1. Clone the repository:
   ```bash
   git clone <repository-url>
   cd debug-bot
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Compile the extension:
   ```bash
   npm run compile
   ```

4. Launch the extension in Development Host:
   - Press `F5` or use the "Run Extension" configuration in VS Code
   - This will open a new Extension Development Host window

## Usage

### Creating Debug Issues

1. **From Context Menu**: Right-click in any file and select "Create Debug Issue"
2. **From Command Palette**: Press `Ctrl+Shift+P` and search for "Debug History: Create Debug Issue"
3. **From Explorer**: Use the "Create Issue" button in the Debug Issues tree view

When creating an issue:
- Enter a descriptive title
- Provide detailed description (optional)
- The extension automatically captures file context, line number, and workspace information

### Managing Issues

- **View Issues**: Check the "Debug Issues" tree view in the Explorer panel
- **Open Issue Details**: Click on any issue to open the detailed panel
- **Edit Issues**: Use the "Edit Issue" button in the issue panel
- **Close/Reopen Issues**: Toggle issue status using the panel controls

### Running Reproductions

1. Use the "Run Reproduce" command from the Command Palette
2. Select an issue from the quick pick menu
3. The extension will:
   - Connect to MCP servers
   - Analyze the issue with Claude
   - Execute Playwright tests
   - Display results in the issue panel

## Configuration

Configure the extension through VS Code settings:

```json
{
  "debugHistory.mcpEndpoints": {
    "mysql": "mysql://localhost:3306/debug_history",
    "playwright": "http://localhost:3001"
  },
  "debugHistory.baseUrl": "http://localhost:3000",
  "debugHistory.claudeApiKey": "your-claude-api-key"
}
```

### Settings Reference

- `debugHistory.mcpEndpoints`: MCP server connection endpoints
- `debugHistory.baseUrl`: Base URL for the debug history application
- `debugHistory.claudeApiKey`: API key for Claude integration (Phase 2)

## Architecture

The extension follows a modular architecture with clear separation of concerns:

```
src/
├── commands/           # Command implementations
├── panels/            # Webview panels
├── providers/         # Tree view providers
├── services/          # MCP client and external services
├── types.ts           # TypeScript type definitions
├── util.ts            # Utility functions
└── extension.ts       # Main extension entry point
```

### Key Components

- **Commands**: Handle user actions (create issue, run reproduce, open panel)
- **Issue Panel**: Webview-based interface for issue management
- **Tree Provider**: Manages the Debug Issues tree view in Explorer
- **MCP Client**: Handles communication with MCP servers (MySQL, Playwright)

## Development Phases

### Phase 0: Scaffolding ✅
- Basic VS Code extension structure
- Command registration and placeholder implementations
- Issue tree view and webview panel
- Configuration and settings

### Phase 1: Database Integration (Coming Soon)
- MySQL MCP server integration
- Persistent issue storage
- CRUD operations for issues and test runs

### Phase 2: Claude Integration (Coming Soon)
- Claude API integration for AI-powered analysis
- Intelligent issue reproduction strategies
- Automated debugging suggestions

### Phase 3: Playwright Integration (Coming Soon)
- Full Playwright MCP server integration
- Automated test execution and trace generation
- Visual test result presentation

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/amazing-feature`
3. Make your changes and add tests
4. Commit your changes: `git commit -m 'Add amazing feature'`
5. Push to the branch: `git push origin feature/amazing-feature`
6. Open a Pull Request

## Development Commands

- `npm run compile`: Compile TypeScript to JavaScript
- `npm run watch`: Watch mode for development
- `F5`: Launch extension in Development Host

## Troubleshooting

### Extension Not Loading
- Ensure all dependencies are installed: `npm install`
- Compile the extension: `npm run compile`
- Check the Output panel for any error messages

### MCP Connection Issues
- Verify MCP server endpoints in settings
- Ensure MCP servers are running and accessible
- Check network connectivity and firewall settings

### Webview Not Displaying
- Ensure the `media/` directory contains required assets
- Check Developer Tools (Help > Toggle Developer Tools) for JavaScript errors

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Support

For issues, feature requests, or questions:
- Create an issue in the GitHub repository
- Check the troubleshooting section above
- Review VS Code extension development documentation