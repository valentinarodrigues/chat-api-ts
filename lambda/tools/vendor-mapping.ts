import { readFileSync } from 'fs';
import { join } from 'path';
import type { ChatCompletionTool } from 'openai/resources';

interface VendorMapping {
  api_to_tables: Record<string, string[]>;
  table_to_packages: Record<string, string[]>;
}

let _mapping: VendorMapping | null = null;
function loadMapping(): VendorMapping {
  if (!_mapping) {
    const p = join(__dirname, '..', 'config', 'vendor_mapping.json');
    _mapping = JSON.parse(readFileSync(p, 'utf-8')) as VendorMapping;
  }
  return _mapping;
}

export const GET_VENDOR_MAPPING_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'get_vendor_mapping',
    description:
      'Resolve vendor mappings. Given an API name, returns which DynamoDB tables it maps to ' +
      'and which packages those tables correspond to. Given a table name, returns its packages. ' +
      'Omit both to get the full mapping.',
    parameters: {
      type: 'object',
      properties: {
        api_name:   { type: 'string', description: "API name to look up (e.g. 'payment-api')" },
        table_name: { type: 'string', description: 'DynamoDB table name to look up packages for' },
      },
    },
  },
};

export function get_vendor_mapping(args: { api_name?: string; table_name?: string }) {
  const mapping = loadMapping();

  if (args.api_name) {
    const tables = mapping.api_to_tables[args.api_name];
    if (!tables) {
      return {
        error: `No mapping found for API '${args.api_name}'`,
        availableApis: Object.keys(mapping.api_to_tables),
      };
    }
    return {
      api: args.api_name,
      tables,
      packages: Object.fromEntries(tables.map(t => [t, mapping.table_to_packages[t] ?? []])),
    };
  }

  if (args.table_name) {
    const packages = mapping.table_to_packages[args.table_name];
    if (!packages) {
      return {
        error: `No mapping found for table '${args.table_name}'`,
        availableTables: Object.keys(mapping.table_to_packages),
      };
    }
    return { table: args.table_name, packages };
  }

  return mapping;
}
