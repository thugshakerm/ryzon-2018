local HttpService = game:GetService("HttpService")
local GuiService = game:GetService("GuiService")
local GameSettings = UserSettings():GetService("UserGameSettings")

local NAMESPACE = "SavedSettings"
local SAVED = "{}                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              "
local DELAY = 0.5

local ENUMS = {
	"SavedQualityLevel",
	"ControlMode",
	"ComputerCameraMovementMode",
	"ComputerMovementMode",
	"TouchCameraMovementMode",
	"TouchMovementMode",
}
local PLAIN = { "MasterVolume", "MouseSensitivity", "CameraYInverted", "PerformanceStatsVisible" }
local VECTORS = { "MouseSensitivityFirstPerson", "MouseSensitivityThirdPerson" }

local function eachSetting(visit)
	for _, name in pairs(ENUMS) do
		visit(name, function(value) return value.Name end, function(saved) return saved end)
	end
	for _, name in pairs(PLAIN) do
		visit(name, function(value) return value end, function(saved) return saved end)
	end
	for _, name in pairs(VECTORS) do
		visit(name, function(value) return { value.X, value.Y } end, function(saved) return Vector2.new(saved[1], saved[2]) end)
	end
end

local function snapshot()
	local values = {}
	eachSetting(function(name, encode)
		pcall(function() values[name] = encode(GameSettings[name]) end)
	end)
	return HttpService:JSONEncode(values)
end

local success, saved = pcall(function() return HttpService:JSONDecode(SAVED) end)
if success and type(saved) == "table" then
	eachSetting(function(name, _, decode)
		if saved[name] ~= nil then
			pcall(function() GameSettings[name] = decode(saved[name]) end)
		end
	end)
end

game:GetService("ScriptContext"):AddCoreScriptLocal("ServerCoreScripts/ServerSocialScript", script.Parent)

local last = snapshot()
local waiting = false
GameSettings.Changed:connect(function()
	if waiting then
		return
	end
	waiting = true
	wait(DELAY)
	waiting = false
	local values = snapshot()
	if values ~= last then
		last = values
		GuiService:BroadcastNotification(HttpService:JSONEncode({ to = NAMESPACE, values = values }), 2018)
	end
end)
