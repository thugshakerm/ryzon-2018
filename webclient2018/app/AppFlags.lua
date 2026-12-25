local CoreGui = game:GetService("CoreGui")

local Modules = CoreGui.RobloxGui.Modules
local FlagSettings = require(Modules.Shell.AchievementManager)

local function enabled()
	return true
end

FlagSettings.IsLuaBottomBarEnabled = enabled
FlagSettings.IsLuaHomePageEnabled = enabled
FlagSettings.IsLuaGamesPageEnabled = enabled

do
	return FlagSettings
end
