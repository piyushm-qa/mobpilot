#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const modelsIndexPath = path.join(__dirname, '..', 'build', 'src', 'models', 'index.js');

function fixModelsIndex() {
  if (!fs.existsSync(modelsIndexPath)) {
    console.log('No models/index.js found to fix');
    return;
  }

  let content = fs.readFileSync(modelsIndexPath, 'utf8');
  
  // Check if already fixed
  if (content.includes('// Initialize sequelize first')) {
    console.log('models/index.js already fixed');
    return;
  }

  // Replace the problematic pattern
  const problematicPattern = /_export\(exports, \{[\s\S]*?\}\);\s*const _sequelize = require\("sequelize"\);/;
  
  if (problematicPattern.test(content)) {
    // Extract the _export block and move sequelize initialization before it
    content = content.replace(
      problematicPattern,
      `const _sequelize = require("sequelize");
const _envConfig = /*#__PURE__*/ _interop_require_default(require("../utils/envConfig"));
function _interop_require_default(obj) {
    return obj && obj.__esModule ? obj : {
        default: obj
    };
}

// Initialize sequelize first
const databaseUrl = _envConfig.default.DATABASE_URL;
const dialect = 'postgres';
const isTestEnv = _envConfig.default.NODE_ENV === 'test';
const sequelize = new _sequelize.Sequelize(databaseUrl, {
    dialect: 'postgres',
    logging: false,
    pool: {
        max: isTestEnv ? 1 : 100,
        min: 0,
        acquire: isTestEnv ? 1000 : 60000,
        idle: isTestEnv ? 1000 : 30000
    }
});

// Then require models
const _User = /*#__PURE__*/ _interop_require_default(require("./User"));
const _VerificationCode = /*#__PURE__*/ _interop_require_default(require("./VerificationCode"));
const _PasswordResetToken = /*#__PURE__*/ _interop_require_default(require("./PasswordResetToken"));
const _Token = /*#__PURE__*/ _interop_require_default(require("./Token"));

// Function-based models
const Module = require('./Module')(sequelize);
const Permission = require('./Permission')(sequelize);
const Role = require('./Role')(sequelize);
const RolePermission = require('./RolePermission')(sequelize);
const UserRole = require('./UserRole')(sequelize);

_export(exports, {
    get Module () {
        return Module;
    },
    get PasswordResetToken () {
        return _PasswordResetToken.default;
    },
    get Permission () {
        return Permission;
    },
    get Role () {
        return Role;
    },
    get RolePermission () {
        return RolePermission;
    },
    get Token () {
        return _Token.default;
    },
    get User () {
        return _User.default;
    },
    get UserRole () {
        return UserRole;
    },
    get VerificationCode () {
        return _VerificationCode.default;
    },
    get closeConnectionDB () {
        return closeConnectionDB;
    },
    get connectDB () {
        return connectDB;
    },
    get default () {
        return _default;
    },
    get sequelize () {
        return sequelize;
    }
});`
    );

    // Remove the remaining redundant parts
    content = content.replace(/const _envConfig = \/\*#__PURE__\*\/ _interop_require_default\(require\("\.\.\/utils\/envConfig"\)\);\s*const _User[\s\S]*?const UserRole = require\('\.\/UserRole'\)\(sequelize\);/, '');

    fs.writeFileSync(modelsIndexPath, content);
    console.log('✅ Fixed models/index.js for SWC build');
  } else {
    console.log('❌ Could not find pattern to fix in models/index.js');
  }
}

fixModelsIndex();